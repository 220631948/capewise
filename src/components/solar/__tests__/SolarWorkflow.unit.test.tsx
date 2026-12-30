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
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Defer dynamic imports of SitesTab and SolarPage inside
 *     withSolarDom so Radix Dialog/Tabs evaluate canUseDOM against JSDOM globals.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';

async function withSolarDom(
  fetchImpl: typeof fetch,
  renderElement: () => React.ReactElement | Promise<React.ReactElement>,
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
    MouseEvent: globalThis.MouseEvent,
    KeyboardEvent: globalThis.KeyboardEvent,
    NodeFilter: globalThis.NodeFilter,
    DocumentFragment: globalThis.DocumentFragment,
    HTMLElement: globalThis.HTMLElement,
    HTMLFormElement: globalThis.HTMLFormElement,
    HTMLInputElement: globalThis.HTMLInputElement,
    HTMLSelectElement: globalThis.HTMLSelectElement,
    SVGElement: globalThis.SVGElement,
    Element: globalThis.Element,
    Node: globalThis.Node,
    getComputedStyle: globalThis.getComputedStyle,
    MutationObserver: globalThis.MutationObserver,
    ResizeObserver: globalThis.ResizeObserver,
    requestAnimationFrame: globalThis.requestAnimationFrame,
    cancelAnimationFrame: globalThis.cancelAnimationFrame,
    fetch: globalThis.fetch,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT,
  };

  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  (dom.window as unknown as Record<string, unknown>).requestAnimationFrame = raf;
  (dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = caf;

  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    EventTarget: dom.window.EventTarget,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    NodeFilter: dom.window.NodeFilter,
    DocumentFragment: dom.window.DocumentFragment,
    HTMLElement: dom.window.HTMLElement,
    HTMLFormElement: dom.window.HTMLFormElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLSelectElement: dom.window.HTMLSelectElement,
    SVGElement: dom.window.SVGElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    MutationObserver: dom.window.MutationObserver,
    ResizeObserver: class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
    requestAnimationFrame: raf,
    cancelAnimationFrame: caf,
    fetch: fetchImpl,
    IS_REACT_ACT_ENVIRONMENT: true,
  });

  const { createRoot } = await import('react-dom/client');
  const element = await renderElement();
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    const element = await renderElement();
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
    const mockFetch: typeof fetch = (async () =>
      new Response(JSON.stringify(SAMPLE_SCREENING_RESPONSE), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    await withSolarDom(
      mockFetch,
      async () => {
        const { ScreenTab } = await import('@/components/solar/ScreenTab');
        return React.createElement(ScreenTab);
      },
      async ({ dom, container }) => {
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

    await withSolarDom(
      mockFetch,
      async () => {
        const { ScreenTab } = await import('@/components/solar/ScreenTab');
        return React.createElement(ScreenTab);
      },
      async ({ dom, container }) => {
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
  it('loads empty tenant state without DEMO_SOLAR_SITE and creates a new roof site via POST /api/solar/sites', async () => {
    let postBody: Record<string, unknown> | null = null;

    const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/solar/sites') && (!init?.method || init.method === 'GET')) {
        return new Response(JSON.stringify({ sites: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/solar/sites') && init?.method === 'POST') {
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

    await withSolarDom(
      mockFetch,
      async () => {
        const { SitesTab } = await import('@/components/solar/SitesTab');
        return React.createElement(SitesTab);
      },
      async ({ dom, container }) => {
      const emptyText = container.textContent ?? '';
      assert.ok(emptyText.includes('No saved solar sites yet'), 'Must render clear empty state');
      assert.ok(!emptyText.includes('Bree Street Commercial Rooftop Array'), 'Must not render DEMO_SOLAR_SITE');
      assert.ok(!emptyText.includes('tenant_companya'), 'Must not leak tenant_companya');
      assert.ok(!emptyText.includes('PBI-046'), 'Must not expose PBI-046');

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

      const bodyText = dom.window.document.body.textContent ?? '';
      assert.ok(!bodyText.includes('vertex overlay not yet available'), 'Unready photo overlay must be hidden');

      const nameInput = dom.window.document.getElementById('solar-site-name') as HTMLInputElement | null;
      assert.ok(nameInput, 'Site Name input must exist in RoofCaptureDialog');

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
        setter?.call(nameInput, 'Claremont Solar Warehouse');
        nameInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });

      const form = nameInput.closest('form');
      assert.ok(form, 'RoofCaptureDialog must contain a form');

      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 30));
      });

      assert.ok(postBody, 'Submitting roof capture form must POST /api/solar/sites');
      assert.equal(postBody.name, 'Claremont Solar Warehouse');
      assert.ok(container.textContent?.includes('Claremont Solar Warehouse'), 'Inspector must display newly saved site');
      assert.ok(container.textContent?.includes('615.4 m²'), 'Inspector must display calculated metric area');
    });
  });
});

describe('SolarPage', () => {
  it('omits all internal tags and contradictory Free, Public, No Login copy', async () => {
    const mockFetch: typeof fetch = (async () =>
      new Response(JSON.stringify(SAMPLE_SCREENING_RESPONSE), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    await withSolarDom(
      mockFetch,
      async () => {
        const { SolarPage } = await import('@/pages/app/SolarPage');
        return React.createElement(SolarPage);
      },
      async ({ container }) => {
        const text = container.textContent ?? '';
        for (const forbidden of ['FEAT-SOL-001', 'D-10', 'PBI-046', 'D-22/D-23', 'D-24', 'OQ4', 'Free, Public, No Login', 'Public Screening — Free']) {
          assert.ok(!text.includes(forbidden), `SolarPage must not contain "${forbidden}"`);
        }
        assert.ok(text.includes('Authenticated Workspace'), 'SolarPage must reflect authenticated workspace guard');
      }
    );
  });

  it('hands off a saved site from SitesTab to InsightsTab with pre-filled azimuth and tilt', async () => {
    const savedSite = {
      id: 'site_kloof_42',
      tenantId: 'tenant_alpha',
      name: 'Kloof Street Office',
      address: '42 Kloof Street, Cape Town',
      erfNumber: 'ERF 4242',
      primaryCrs: 'EPSG:32734',
      centerCoordinate: [18.412, -33.929],
      totalRoofAreaM2: 320,
      createdAt: '2026-12-20T10:00:00Z',
      updatedAt: '2026-12-20T10:00:00Z',
      roofCaptures: [
        {
          id: 'roof_kloof_north',
          name: 'North Main Plane',
          coordinates: [
            [
              [18.4119, -33.9289],
              [18.4121, -33.9289],
              [18.4121, -33.9291],
              [18.4119, -33.9291],
              [18.4119, -33.9289],
            ],
          ],
          estimatedAreaM2: 320,
          pitchDegrees: 24,
          azimuthDegrees: 18,
          crs: 'EPSG:32734',
          provenance: 'USER_AUTHORED',
          createdAt: '2026-12-20T10:00:00Z',
        },
      ],
    };

    const mockFetch: typeof fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/solar/screening')) {
        return new Response(JSON.stringify(SAMPLE_SCREENING_RESPONSE), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/solar/sites')) {
        return new Response(JSON.stringify({ sites: [savedSite] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/solar/tariffs/plans')) {
        return new Response(JSON.stringify({ status: 'ok', plans: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/solar/tariffs/staleness')) {
        return new Response(JSON.stringify({ status: 'ok', warnings: [], warningCount: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }) as typeof fetch;

    await withSolarDom(
      mockFetch,
      async () => {
        const { SolarPage } = await import('@/pages/app/SolarPage');
        return React.createElement(SolarPage);
      },
      async ({ dom, container }) => {
      const sitesTabTrigger = Array.from(container.querySelectorAll('[role="tab"]')).find((el) =>
        el.textContent?.includes('Sites')
      ) as HTMLElement | undefined;
      assert.ok(sitesTabTrigger, 'Sites tab trigger must exist');

      await act(async () => {
        sitesTabTrigger.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
        sitesTabTrigger.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
        sitesTabTrigger.click();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
      });

      const openInsightsBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Evaluate in Insights')
      );
      assert.ok(openInsightsBtn, 'SitesTab must show Evaluate in Insights CTA when a site is loaded');

      await act(async () => {
        openInsightsBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 80));
      });

      const siteSelect = container.querySelector('#insights-site-select') as HTMLSelectElement | null;
      const azimuthInput = container.querySelector('#insights-azimuth') as HTMLInputElement | null;
      const tiltInput = container.querySelector('#insights-tilt') as HTMLInputElement | null;

      assert.ok(siteSelect, 'InsightsTab saved-site selector must render after handoff');
      assert.equal(siteSelect.value, 'site_kloof_42', 'Persisted site must be selected in InsightsTab');
      assert.equal(azimuthInput?.value, '18', 'Azimuth must pre-fill from primary roof plane');
      assert.equal(tiltInput?.value, '24', 'Tilt must pre-fill from primary roof plane');
    });
  });
});

describe('InsightsTab', () => {
  it('renders tariff staleness alerts, pre-fills saved site roof geometry, sends batteryReplacement and tariffClass, and shows synthetic load notice', async () => {
    const savedSite = {
      id: 'site_bree_101',
      tenantId: 'tenant_alpha',
      name: 'Bree Street Depot',
      address: '101 Bree Street, Cape Town',
      erfNumber: 'ERF 101',
      primaryCrs: 'EPSG:32734',
      centerCoordinate: [18.42, -33.922],
      totalRoofAreaM2: 450,
      createdAt: '2026-12-20T10:00:00Z',
      updatedAt: '2026-12-20T10:00:00Z',
      roofCaptures: [
        {
          id: 'roof_bree_1',
          name: 'Primary Roof',
          coordinates: [
            [
              [18.4199, -33.9219],
              [18.4201, -33.9219],
              [18.4201, -33.9221],
              [18.4199, -33.9221],
              [18.4199, -33.9219],
            ],
          ],
          estimatedAreaM2: 450,
          pitchDegrees: 22,
          azimuthDegrees: 35,
          crs: 'EPSG:32734',
          provenance: 'USER_AUTHORED',
          createdAt: '2026-12-20T10:00:00Z',
        },
      ],
    };

    let dispatchBody: {
      siteId: string;
      tariffClass?: string;
      pv: { azimuthDegrees?: number; tiltDegrees?: number };
    } | null = null;
    const financingBodies: Array<{
      batteryReplacement?: { replacementYear: number; replacementCostZar: number };
    }> = [];
    let dossierBody: {
      siteId: string;
      tariffClass?: string;
      batteryReplacement?: { replacementYear: number; replacementCostZar: number };
    } | null = null;

    const mockFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/solar/sites')) {
        return new Response(JSON.stringify({ sites: [savedSite] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/solar/tariffs/plans')) {
        return new Response(
          JSON.stringify({
            status: 'ok',
            plans: [
              {
                id: 'coct-residential-home-user-2024-2025',
                distributor: 'CITY_OF_CAPE_TOWN',
                tariffName: 'City of Cape Town Home User',
                tariffClass: 'RESIDENTIAL',
                effectiveFiscalYear: '2024/2025',
                effectiveFrom: '2024-07-01',
                effectiveTo: '2025-06-30',
                fixedDailyChargeZar: 11.12,
                isTimeOfUse: false,
                exportTariffZarPerKwh: 1.25,
                exportApproved: true,
                sourceCitation: 'CoCT FY 2024/2025',
              },
              {
                id: 'coct-commercial-small-tou-2024-2025',
                distributor: 'CITY_OF_CAPE_TOWN',
                tariffName: 'City of Cape Town Small Power TOU',
                tariffClass: 'COMMERCIAL_SMALL',
                effectiveFiscalYear: '2024/2025',
                effectiveFrom: '2024-07-01',
                effectiveTo: '2025-06-30',
                fixedDailyChargeZar: 28.5,
                isTimeOfUse: true,
                exportTariffZarPerKwh: 1.25,
                exportApproved: true,
                sourceCitation: 'CoCT FY 2024/2025',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/solar/tariffs/staleness')) {
        return new Response(
          JSON.stringify({
            status: 'ok',
            checkedAt: '2026-12-29T00:00:00.000Z',
            warningCount: 2,
            warnings: [
              {
                tariffPlanId: 'coct-residential-home-user-2024-2025',
                distributor: 'CITY_OF_CAPE_TOWN',
                effectiveFrom: '2024-07-01',
                effectiveTo: '2025-06-30',
                severity: 'STALE_EXPIRED',
                daysUntilExpiry: -180,
                message: 'City of Cape Town tariff expired on 2025-06-30.',
              },
              {
                tariffPlanId: 'eskom-direct-miniflex-tou-2025-2026',
                distributor: 'ESKOM_DIRECT',
                effectiveFrom: '2025-04-01',
                effectiveTo: '2027-01-15',
                severity: 'STALE_SOON',
                daysUntilExpiry: 17,
                message: 'Eskom Direct tariff expires in 17 days.',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/solar/dispatch/compare') && init?.method === 'POST') {
        dispatchBody = JSON.parse(String(init.body));
        return new Response(
          JSON.stringify({
            siteId: dispatchBody.siteId,
            assessmentTimestamp: '2026-12-29T00:00:00.000Z',
            simulationIntervalCount: 8760,
            applicableDistributor: null,
            provenance: 'MODELLED',
            seed: 42,
            computeDurationMs: 12,
            coctBranch: {
              tariffPlan: {
                id: 'coct-commercial-small-tou-2024-2025',
                distributor: 'CITY_OF_CAPE_TOWN',
                tariffName: 'City of Cape Town Small Power TOU',
                tariffClass: 'COMMERCIAL_SMALL',
                effectiveFiscalYear: '2024/2025',
                sourceCitation: 'CoCT FY 2024/2025',
              },
              causalSummary: {
                totalPvYieldKwh: 8200,
                selfConsumptionPercent: 74.5,
                totalGridExportKwh: 1400,
                totalSavingsZar: 31000,
              },
              perfectForesightSummary: {
                totalSavingsZar: 34500,
              },
            },
            eskomBranch: {
              tariffPlan: {
                id: 'eskom-direct-miniflex-tou-2024-2025',
                distributor: 'ESKOM_DIRECT',
                tariffName: 'Eskom Miniflex Low Voltage TOU',
                tariffClass: 'COMMERCIAL_SMALL',
                effectiveFiscalYear: '2024/2025',
                sourceCitation: 'Eskom FY 2024/2025',
              },
              causalSummary: {
                totalPvYieldKwh: 8200,
                selfConsumptionPercent: 74.5,
                totalGridExportKwh: 0,
                totalSavingsZar: 28000,
              },
              perfectForesightSummary: {
                totalSavingsZar: 31500,
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/solar/financing/calculate') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body));
        financingBodies.push(body);
        return new Response(
          JSON.stringify({
            baseMetrics: {
              simplePaybackYears: 5.4,
              discountedPaybackYears: 7.1,
              netPresentValueZar: 185000,
              internalRateOfReturnPercent: 18.2,
              totalLifetimeSavingsZar: 920000,
              totalLifetimeNetBenefitZar: 650000,
              cashFlows: [],
              provenance: 'MODELLED',
              assumptions: {
                lifespanYears: 20,
                discountRatePercent: 8.5,
                tariffEscalationPercent: 10,
                pvDegradationPercent: 0.5,
                opexPercent: 1,
                batteryReplacementIncluded: Boolean(body.batteryReplacement),
              },
            },
            scenarios: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/solar/reports/dossier') && init?.method === 'POST') {
        dossierBody = JSON.parse(String(init.body));
        return new Response(
          JSON.stringify({
            status: 'ok',
            tier: 'PLAIN',
            pdfBase64: Buffer.from('%PDF-1.4\n%test\n').toString('base64'),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }) as typeof fetch;

    await withSolarDom(
      mockFetch,
      async () => {
        const { InsightsTab } = await import('@/components/solar/InsightsTab');
        return React.createElement(InsightsTab);
      },
      async ({ dom, container }) => {
      // 1. Verify staleness alert banner renders STALE_EXPIRED and STALE_SOON alerts
      const initialText = container.textContent ?? '';
      assert.ok(initialText.includes('Tariff schedule staleness warning'), 'Must render tariff staleness banner');
      assert.ok(initialText.includes('City of Cape Town tariff expired on 2025-06-30.'), 'Must show STALE_EXPIRED warning');
      assert.ok(initialText.includes('Eskom Direct tariff expires in 17 days.'), 'Must show STALE_SOON warning');

      // 2. Select saved site and verify roof azimuth & tilt pre-fill
      const siteSelect = container.querySelector('#insights-site-select') as HTMLSelectElement | null;
      assert.ok(siteSelect, 'Saved site selector must exist');

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value')?.set;
        setter?.call(siteSelect, 'site_bree_101');
        siteSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      });

      const azimuthInput = container.querySelector('#insights-azimuth') as HTMLInputElement | null;
      const tiltInput = container.querySelector('#insights-tilt') as HTMLInputElement | null;
      assert.equal(azimuthInput?.value, '35', 'Azimuth must pre-fill from saved site');
      assert.equal(tiltInput?.value, '22', 'Tilt must pre-fill from saved site');

      // 3. Select COMMERCIAL_SMALL tariff class
      const tariffSelect = container.querySelector('#insights-tariff-class') as HTMLSelectElement | null;
      assert.ok(tariffSelect, 'Tariff class selector must exist');
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, 'value')?.set;
        setter?.call(tariffSelect, 'COMMERCIAL_SMALL');
        tariffSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      });

      // 4. Verify default battery replacement inputs (year 10, R 65,000 for 10 kWh)
      const replacementYearInput = container.querySelector('#insights-battery-replacement-year') as HTMLInputElement | null;
      const replacementCostInput = container.querySelector('#insights-battery-replacement-cost') as HTMLInputElement | null;
      assert.equal(replacementYearInput?.value, '10', 'Default battery replacement year must be 10');
      assert.equal(replacementCostInput?.value, '65000', 'Default battery replacement cost must be 65000 for 10 kWh');

      // 5. Run assessment
      const runBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Run Assessment')
      );
      assert.ok(runBtn, 'Run Assessment button must exist');

      await act(async () => {
        runBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });

      assert.ok(dispatchBody, 'Dispatch compare request must be sent');
      assert.equal(dispatchBody.siteId, 'site_bree_101', 'Dispatch must send persisted siteId');
      assert.equal(dispatchBody.tariffClass, 'COMMERCIAL_SMALL', 'Dispatch must send selected tariffClass');
      assert.equal(dispatchBody.pv.azimuthDegrees, 35, 'Dispatch must send pre-filled azimuth');
      assert.equal(dispatchBody.pv.tiltDegrees, 22, 'Dispatch must send pre-filled tilt');

      assert.equal(financingBodies.length, 2, 'Both CoCT and Eskom financing requests must be sent');
      for (const body of financingBodies) {
        assert.deepEqual(
          body.batteryReplacement,
          { replacementYear: 10, replacementCostZar: 65000 },
          'Both financing requests must include batteryReplacement'
        );
      }

      const resultsText = container.textContent ?? '';
      assert.ok(resultsText.includes('Synthetic Annual Load Profile'), 'Results must label synthetic annual load profile');
      assert.ok(resultsText.includes('Included in cash flows'), 'Results must indicate battery replacement is included');

      // 6. Switch to Reports sub-tab and download plain dossier
      const prevCreateObjectURL = URL.createObjectURL;
      const prevRevokeObjectURL = URL.revokeObjectURL;
      URL.createObjectURL = () => 'blob:mock-pdf';
      URL.revokeObjectURL = () => {};

      try {
        const reportsTab = Array.from(container.querySelectorAll('[role="tab"]')).find((el) =>
          el.textContent?.includes('Reports')
        ) as HTMLElement | undefined;
        assert.ok(reportsTab, 'Reports sub-tab must exist');

        await act(async () => {
          reportsTab.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
          reportsTab.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
          reportsTab.click();
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 20));
        });

        const downloadPlainBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Download Plain Report')
        );
        assert.ok(downloadPlainBtn, 'Download Plain Report button must exist');

        await act(async () => {
          downloadPlainBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 40));
        });

        assert.ok(dossierBody, 'Dossier request must be sent');
        assert.equal(dossierBody.siteId, 'site_bree_101', 'Dossier must send persisted siteId');
        assert.equal(dossierBody.tariffClass, 'COMMERCIAL_SMALL', 'Dossier must send selected tariffClass');
        assert.deepEqual(
          dossierBody.batteryReplacement,
          { replacementYear: 10, replacementCostZar: 65000 },
          'Dossier must forward batteryReplacement'
        );
      } finally {
        URL.createObjectURL = prevCreateObjectURL;
        URL.revokeObjectURL = prevRevokeObjectURL;
      }
    });
  });
});
