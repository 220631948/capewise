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

  it('renders + Add Roof Plane, accessible coordinate fallback, and Model in Insights handoff on saved sites', async () => {
    const savedSite = {
      id: 'solar_site_bree_01',
      tenantId: 'tenant_studio',
      name: 'Bree Street Commercial',
      address: '142 Bree Street, Cape Town',
      erfNumber: 'ERF 8921',
      primaryCrs: 'EPSG:32734',
      centerCoordinate: [18.4242, -33.925],
      totalRoofAreaM2: 420,
      createdAt: '2026-12-26T00:00:00.000Z',
      updatedAt: '2026-12-26T00:00:00.000Z',
      roofCaptures: [
        {
          id: 'roof_north_01',
          name: 'Main North Roof',
          coordinates: [
            [
              [18.4241, -33.9249],
              [18.4243, -33.9249],
              [18.4243, -33.9251],
              [18.4241, -33.9251],
              [18.4241, -33.9249],
            ],
          ],
          estimatedAreaM2: 420,
          pitchDegrees: 22,
          azimuthDegrees: 5,
          crs: 'EPSG:32734',
          provenance: 'USER_AUTHORED',
          createdAt: '2026-12-26T00:00:00.000Z',
        },
      ],
    };

    const handedOff: Array<{ siteId: string; roofId?: string }> = [];

    const siteFetch: typeof fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/solar/sites')) {
        return new Response(JSON.stringify({ sites: [savedSite] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }) as typeof fetch;

    await withSolarDom(
      siteFetch,
      async () => {
        const { SitesTab } = await import('@/components/solar/SitesTab');
        return React.createElement(SitesTab, {
          onModelInInsights: (site, roofId) => {
            handedOff.push({ siteId: site.id, roofId });
          },
        });
      },
      async ({ dom, container }) => {
        const text = container.textContent ?? '';
        assert.ok(text.includes('Add Roof Plane'), 'Sidebar must expose Add Roof Plane button');
        assert.ok(!text.includes('+ New Site'), 'Sidebar must not render legacy + New Site label');
        assert.ok(
          text.includes('Coordinate Inspector & Manual Fallback'),
          'SitesTab must render collapsible accessible coordinate inspector',
        );

        const modelBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Model in Insights'),
        );
        assert.ok(modelBtn, 'Model in Insights CTA must render for saved site');

        await act(async () => {
          modelBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });

        assert.deepStrictEqual(handedOff, [
          { siteId: 'solar_site_bree_01', roofId: 'roof_north_01' },
        ]);
      },
    );
  });
});
