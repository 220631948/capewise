/**
 * ============================================================
 * FILE: src/pages/app/__tests__/SolarPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for SolarPage, ScreenTab, and SitesTab verifying that
 *   direct visits to /app/solar render the live API-backed authenticated
 *   workspace, never trap users on an infinite tile loading skeleton,
 *   omit hardcoded demo tenant data and unwired Save Polygon stubs,
 *   and expose zero internal spec tags or contradictory public/no-login claims.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';

async function withSolarDom(
  fetchImpl: typeof fetch,
  renderElement: () => Promise<React.ReactElement>,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/solar',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevSVGElement = globalThis.SVGElement;
  const prevElement = globalThis.Element;
  const prevNode = globalThis.Node;
  const prevEvent = globalThis.Event;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevEventTarget = globalThis.EventTarget;
  const prevMouseEvent = globalThis.MouseEvent;
  const prevKeyboardEvent = globalThis.KeyboardEvent;
  const prevMutationObserver = globalThis.MutationObserver;
  const prevNodeFilter = globalThis.NodeFilter;
  const prevResizeObserver = globalThis.ResizeObserver;
  const prevGetComputedStyle = globalThis.getComputedStyle;
  const prevRAF = globalThis.requestAnimationFrame;
  const prevCAF = globalThis.cancelAnimationFrame;
  const prevFetch = globalThis.fetch;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).EventTarget = dom.window.EventTarget;
  (globalThis as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
  (globalThis as Record<string, unknown>).KeyboardEvent = dom.window.KeyboardEvent;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).NodeFilter = dom.window.NodeFilter;
  (globalThis as Record<string, unknown>).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) => clearTimeout(id);
  globalThis.fetch = fetchImpl;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const element = await renderElement();
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/solar'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/app/solar',
              element,
            })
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
    globalThis.fetch = prevFetch;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).SVGElement = prevSVGElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).EventTarget = prevEventTarget;
    (globalThis as Record<string, unknown>).MouseEvent = prevMouseEvent;
    (globalThis as Record<string, unknown>).KeyboardEvent = prevKeyboardEvent;
    (globalThis as Record<string, unknown>).MutationObserver = prevMutationObserver;
    (globalThis as Record<string, unknown>).NodeFilter = prevNodeFilter;
    (globalThis as Record<string, unknown>).ResizeObserver = prevResizeObserver;
    (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRAF;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCAF;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

const LIVE_SCREENING_FETCH: typeof fetch = (async (input: RequestInfo | URL) => {
  const url = typeof input === 'string' ? input : input.toString();
  if (url.includes('/api/solar/screening')) {
    return new Response(
      JSON.stringify({
        status: 'ok',
        tileVersion: '2026-11-12-v1',
        generatedAt: '2026-12-25T10:00:00.000Z',
        suburbCount: 1,
        metrics: [
          {
            suburbId: 'sea_point',
            suburbName: 'Sea Point',
            centroid: [18.3886, -33.9169],
            metric: 'roi',
            value: 1120000,
            unit: 'ZAR/yr',
            provenance: 'Modelled',
            sourceCitation: 'PVGIS TMY v6 · CoCT Home User tariff',
            tileVersion: '2026-11-12-v1',
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
  if (url.includes('/api/solar/sites')) {
    return new Response(JSON.stringify({ sites: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
}) as typeof fetch;

describe('SolarPage & Live Solar Tabs', () => {
  it('renders authenticated SolarPage with live screening data and zero internal tags or public/no-login claims', async () => {
    await withSolarDom(
      LIVE_SCREENING_FETCH,
      async () => {
        const { SolarPage } = await import('@/pages/app/SolarPage');
        return React.createElement(SolarPage);
      },
      async ({ container }) => {
        const text = container.textContent ?? '';

        assert.ok(text.includes('Solar Analysis'), 'must render Solar Analysis heading');
        assert.ok(text.includes('Authenticated Workspace'), 'must indicate authenticated workspace');
        assert.ok(text.includes('Sea Point'), 'ScreenTab must render live screening suburbs');
        assert.ok(!text.includes('Loading solar tiles'), 'must never trap users on Loading solar tiles skeleton');

        // Zero internal spec IDs or contradictory public/no-login claims
        for (const forbidden of [
          'FEAT-SOL-001',
          'D-10',
          'PBI-046',
          'D-22/D-23',
          'D-24',
          'OQ4',
          'Free, Public, No Login',
          'Public Screening — Free',
        ]) {
          assert.ok(!text.includes(forbidden), `SolarPage must not expose "${forbidden}"`);
        }
      }
    );
  });

  it('loads tenant-scoped SitesTab without DEMO_SOLAR_SITE, PBI-046, or unwired Save Polygon stub', async () => {
    await withSolarDom(
      LIVE_SCREENING_FETCH,
      async () => {
        const { SitesTab } = await import('@/components/solar/SitesTab');
        return React.createElement(SitesTab);
      },
      async ({ container }) => {
        const text = container.textContent ?? '';
        assert.ok(!text.includes('PBI-046'), 'SitesTab must not expose PBI-046');
        assert.ok(!text.includes('tenant_companya'), 'SitesTab must not render hardcoded demo tenant data');
        assert.ok(!text.includes('Save Polygon'), 'SitesTab must not render unwired Save Polygon stub');
        assert.ok(
          text.includes('No saved solar sites yet') && text.includes('Capture Roof Site'),
          'SitesTab must render live empty state with Capture Roof Site CTA'
        );
      }
    );
  });

  it('debounces erf lookup (>=300ms), seeds polygon without manual coordinate entry, and supports Add Roof Plane and Model in Insights handoff', async () => {
    let searchCalls = 0;
    let detailCalls = 0;
    let addRoofBody: { name: string; coordinates: [number, number][][]; pitchDegrees: number; azimuthDegrees: number } | null = null;
    let dispatchBody: { siteId?: string } | null = null;

    const existingSite = {
      id: 'solar_site_bree_1',
      tenantId: 'tenant_live',
      name: '2 Long Street, Cape Town CBD',
      erfNumber: 'ERF 582',
      address: '2 Long Street, Cape Town CBD',
      primaryCrs: 'EPSG:32734' as const,
      centerCoordinate: [18.4233, -33.9189] as [number, number],
      totalRoofAreaM2: 300,
      createdAt: '2026-12-25T10:00:00Z',
      updatedAt: '2026-12-25T10:00:00Z',
      roofCaptures: [
        {
          id: 'roof_bree_1',
          name: 'Main North Plane',
          coordinates: [
            [
              [18.4232, -33.9188],
              [18.4234, -33.9188],
              [18.4234, -33.919],
              [18.4232, -33.919],
              [18.4232, -33.9188],
            ] as [number, number][],
          ],
          estimatedAreaM2: 300,
          pitchDegrees: 22,
          azimuthDegrees: 12,
          crs: 'EPSG:32734' as const,
          provenance: 'USER_AUTHORED' as const,
          createdAt: '2026-12-25T10:00:00Z',
        },
      ],
    };

    const workflowFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method || 'GET';

      if (url.includes('/api/solar/screening')) {
        return LIVE_SCREENING_FETCH(input, init);
      }
      if (url.includes('/api/search')) {
        searchCalls++;
        return new Response(
          JSON.stringify({
            hits: [
              {
                objectID: '1029',
                id: '1029',
                name: '5 Retreat Road, Cafda Village',
                erfNumber: '1029',
                address: { street: '5 Retreat Road, Cafda Village', city: 'Cape Town' },
                suburb: 'Cafda Village',
                center: [-34.0547, 18.4877],
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/parcels/detail/1029')) {
        detailCalls++;
        return new Response(
          JSON.stringify({
            id: '1029',
            objectId: 1029,
            erfNumber: '1029',
            address: '5 Retreat Road, Cafda Village, Cape Town',
            center: { lng: 18.472, lat: -34.058 },
            coordinates: [
              [
                [18.4718, -34.0579],
                [18.4722, -34.0579],
                [18.4722, -34.0581],
                [18.4718, -34.0581],
                [18.4718, -34.0579],
              ],
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/solar/sites/solar_site_bree_1/roofs') && method === 'POST') {
        addRoofBody = JSON.parse(String(init?.body || '{}'));
        const newPlane = {
          id: 'roof_bree_2',
          name: addRoofBody.name,
          coordinates: addRoofBody.coordinates,
          estimatedAreaM2: 180,
          pitchDegrees: addRoofBody.pitchDegrees,
          azimuthDegrees: addRoofBody.azimuthDegrees,
          crs: 'EPSG:32734',
          provenance: 'USER_AUTHORED',
          createdAt: '2026-12-25T11:00:00Z',
        };
        const updatedSite = {
          ...existingSite,
          totalRoofAreaM2: 480,
          roofCaptures: [...existingSite.roofCaptures, newPlane],
          updatedAt: '2026-12-25T11:00:00Z',
        };
        return new Response(JSON.stringify({ site: updatedSite, roofCapture: newPlane }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/solar/sites') && method === 'GET') {
        return new Response(JSON.stringify({ sites: [existingSite] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/solar/dispatch/compare') && method === 'POST') {
        dispatchBody = JSON.parse(String(init?.body || '{}'));
        return new Response(JSON.stringify({ error: 'mock stop' }), { status: 500 });
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }) as typeof fetch;

    await withSolarDom(
      workflowFetch,
      async () => {
        const { SolarPage } = await import('@/pages/app/SolarPage');
        return React.createElement(SolarPage);
      },
      async ({ dom, container }) => {
        // Switch to Sites tab
        const sitesTabBtn = Array.from(container.querySelectorAll('button[role="tab"]')).find((b) =>
          b.textContent?.includes('Sites')
        ) as HTMLButtonElement | undefined;
        assert.ok(sitesTabBtn, 'Sites tab trigger must render');

        await act(async () => {
          sitesTabBtn.click();
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 40));
        });

        // Verify '+ Add Roof Plane' replaced '+ New Site'
        const addPlaneBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Add Roof Plane')
        );
        assert.ok(addPlaneBtn, 'Roof Planes sidebar must render Add Roof Plane button');

        // Open Capture Roof Site dialog to verify debounced erf lookup + collapsed Advanced Coordinates
        const captureBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Capture Roof Site')
        );
        assert.ok(captureBtn);
        await act(async () => {
          captureBtn.click();
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });

        assert.equal(
          dom.window.document.getElementById('solar-polygon-vertices'),
          null,
          'Raw coordinate textarea must be collapsed by default under Advanced Coordinates'
        );

        const lookupInput = dom.window.document.getElementById('solar-parcel-lookup') as HTMLInputElement | null;
        assert.ok(lookupInput, 'Debounced parcel lookup input must render');

        await act(async () => {
          const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
          setter?.call(lookupInput, '1029');
          lookupInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        });
        // Immediately after typing (<300ms), search must not have fired yet
        assert.equal(searchCalls, 0, 'Parcel lookup must debounce by at least 300ms');

        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 350));
        });
        assert.equal(searchCalls, 1, 'Parcel lookup must call /api/search after 300ms debounce');

        const resultBtn = Array.from(dom.window.document.querySelectorAll('ul[aria-label="Matching Cape Town parcels"] button'))[0] as HTMLButtonElement | undefined;
        assert.ok(resultBtn, 'Search result button must render');

        await act(async () => {
          resultBtn.click();
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 40));
        });
        assert.equal(detailCalls, 1, 'Selecting a parcel with numeric objectId must query /api/parcels/detail/:identifier');

        const nameInput = dom.window.document.getElementById('solar-site-name') as HTMLInputElement;
        assert.ok(nameInput.value.includes('Retreat Road'), 'Selecting parcel must populate Site Name');

        // Close capture dialog
        const closeBtn = Array.from(dom.window.document.querySelectorAll('[role="dialog"] button')).find(
          (b: Element) => b.textContent?.includes('Close')
        ) as HTMLButtonElement | undefined;
        await act(async () => {
          closeBtn?.click();
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });

        // Click '+ Add Roof Plane' and submit
        await act(async () => {
          addPlaneBtn.click();
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });

        const addForm = dom.window.document.querySelector('[role="dialog"] form') as HTMLFormElement | null;
        assert.ok(addForm, 'Add Roof Plane dialog form must render');
        await act(async () => {
          addForm.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 40));
        });

        assert.ok(addRoofBody, 'Submitting Add Roof Plane must POST /api/solar/sites/:siteId/roofs');
        assert.ok(container.textContent?.includes('480 m²'), 'Cumulative roof area must update to 480 m²');

        // Click 'Model in Insights' -> switches to Insights with site pre-selected and pre-filled
        const modelBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Model in Insights')
        );
        assert.ok(modelBtn, 'Model in Insights button must render on saved site');

        await act(async () => {
          modelBtn.click();
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 80));
        });

        const selector = container.querySelector('#insights-site-selector') as HTMLSelectElement | null;
        assert.ok(selector, 'Insights tab must mount with Saved Site selector');
        assert.equal(selector.value, 'solar_site_bree_1', 'Model in Insights must preserve active site selection');

        const tiltInput = container.querySelector('#insights-tilt') as HTMLInputElement;
        const azimuthInput = container.querySelector('#insights-azimuth') as HTMLInputElement;
        assert.equal(Number(tiltInput.value), 22, 'Insights tilt must pre-fill from selected site');
        assert.equal(Number(azimuthInput.value), 12, 'Insights azimuth must pre-fill from selected site');

        const runBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Run Assessment')
        );
        assert.ok(runBtn);
        await act(async () => {
          runBtn.click();
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 40));
        });
        assert.equal(dispatchBody?.siteId, 'solar_site_bree_1', 'Dispatch must receive real saved siteId after handoff');
      }
    );
  });
});
