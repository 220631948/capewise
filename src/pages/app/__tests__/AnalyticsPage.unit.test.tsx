/**
 * ============================================================
 * FILE: src/pages/app/__tests__/AnalyticsPage.unit.test.tsx
 * PURPOSE:
 *   Unit and DOM interaction tests for AnalyticsPage covering:
 *   - Authorization: Bearer <token> attachment on POST /api/analytics/bigquery
 *   - Canonical lowercase role gating (super_admin, tenant_admin, standard_user)
 *     and zero BigQuery requests on tab switch for standard_user
 *   - Locate on Map navigation to /app/map with typed buildCameraHandoff state
 *     resolved by resolveMapHandoff
 *   - Client-side React Router Link to /app/map on the demo seed banner (no wcgp-1029)
 *   - Local Parcel Studio sample-only preview relabeling, persistent disclaimer,
 *     and zero fake CSV file-write claims across all templates
 *
 * RESPONSIBILITIES:
 *   - Verify pure exported helpers (canRunBigQueryRole, buildBigQueryRowMapHandoff, getSamplePreviewLines)
 *   - Verify interactive DOM behavior in JSDOM with MemoryRouter and mocked fetch
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite executed by `npm run test:unit` and `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - jsdom, react, react-dom/client, react-router
 *   - @/pages/app/AnalyticsPage
 *   - @/lib/mapNavigationState (resolveMapHandoff)
 *   - @/contexts/useProfile (ProfileContext)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to verify BigQuery Bearer auth, canonical role gating,
 *     map camera handoff, demo banner Link, and Local Parcel Studio sample preview.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import { resolveMapHandoff } from '@/lib/mapNavigationState';

interface CapturedLocation {
  pathname: string;
  state: unknown;
}

function makeProfileContext(role: string): ProfileContextValue {
  const isSuperAdmin = role === 'super_admin';
  const isTenantAdmin = role === 'tenant_admin';
  return {
    profile: {
      uid: 'test-user-1',
      fullName: 'Analytics Test User',
      role,
      tenantId: 'tenant-1',
      tenantName: 'CapeWise QA',
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      defaultZoom: 14,
      defaultBasemap: 'streets',
      theme: 'light',
    },
    loading: false,
    error: null,
    updateProfile: async () => {},
    isAdmin: isSuperAdmin || isTenantAdmin,
    isSuperAdmin,
    isTenantAdmin,
    browseMode: isSuperAdmin || isTenantAdmin ? 'admin' : 'general',
    toggleBrowseMode: () => {},
    setBrowseMode: () => {},
  };
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

function activateRadixTab(dom: JSDOM, element: HTMLElement): void {
  element.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
  element.dispatchEvent(new dom.window.MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
  element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
}

interface HarnessOptions {
  role: string;
  getIdToken?: () => Promise<string | null>;
  fetchImpl?: typeof fetch;
}

async function withAnalyticsDom(
  options: HarnessOptions,
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    getLastLocation: () => CapturedLocation;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/analytics',
  });

  const g = globalThis as Record<string, unknown>;
  const prevKeys = [
    'window',
    'document',
    'localStorage',
    'IS_REACT_ACT_ENVIRONMENT',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'HTMLElement',
    'SVGElement',
    'Element',
    'Node',
    'NodeFilter',
    'MutationObserver',
    'ResizeObserver',
    'Event',
    'EventTarget',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'HTMLInputElement',
    'HTMLButtonElement',
    'HTMLFormElement',
    'fetch',
  ] as const;

  const saved: Record<string, unknown> = {};
  for (const key of prevKeys) {
    saved[key] = g[key];
  }

  dom.window.scrollTo = () => {};
  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.MutationObserver = dom.window.MutationObserver;
  g.Event = dom.window.Event;
  g.EventTarget = dom.window.EventTarget;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  g.IS_REACT_ACT_ENVIRONMENT = true;
  if (options.fetchImpl) {
    g.fetch = options.fetchImpl;
  }

  const { createRoot } = await import('react-dom/client');
  const { AnalyticsPage } = await import('@/pages/app/AnalyticsPage');

  let lastLocation: CapturedLocation = { pathname: '/app/analytics', state: null };

  const LocationTracker: React.FC = () => {
    const loc = useLocation();
    lastLocation = { pathname: loc.pathname, state: loc.state };
    return null;
  };

  const MapStub: React.FC = () => {
    const loc = useLocation();
    lastLocation = { pathname: loc.pathname, state: loc.state };
    return React.createElement('div', { 'data-testid': 'map-destination' }, 'Map Destination');
  };

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          ProfileContext.Provider,
          { value: makeProfileContext(options.role) },
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/analytics'] },
            React.createElement(LocationTracker),
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/app/analytics',
                element: React.createElement(AnalyticsPage, { getIdToken: options.getIdToken }),
              }),
              React.createElement(Route, {
                path: '/app/map',
                element: React.createElement(MapStub),
              }),
            ),
          ),
        ),
      );
    });
    await flushMicrotasks();

    await fn({
      dom,
      container,
      getLastLocation: () => lastLocation,
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.window.close();
    for (const key of prevKeys) {
      if (saved[key] === undefined) {
        delete g[key];
      } else {
        g[key] = saved[key];
      }
    }
  }
}

describe('AnalyticsPage interactive behavior', () => {
  it('attaches Authorization: Bearer <token> for tenant_admin and locates returned rows on /app/map', async () => {
    const fetchCalls: Array<{ url: string; headers: Record<string, string>; body: string }> = [];

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const rawHeaders = (init?.headers ?? {}) as Record<string, string>;
      fetchCalls.push({
        url,
        headers: { ...rawHeaders },
        body: String(init?.body ?? ''),
      });
      return new Response(
        JSON.stringify({
          rows: [
            {
              osm_id: '90842031',
              name: 'Groote Schuur Academic Hospital',
              amenity: 'hospital',
              geom: 'POINT(18.4628 -33.9416)',
              lat: -33.9416,
              lng: 18.4628,
            },
          ],
          simulated: true,
          credentialsMissing: true,
          message: 'Simulated OSM baseline',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    await withAnalyticsDom(
      {
        role: 'tenant_admin',
        getIdToken: async () => 'unit-test-bearer-value',
        fetchImpl: mockFetch,
      },
      async ({ dom, container, getLastLocation }) => {
        const bqTab = container.querySelector('#tab-bigquery-sql') as HTMLElement | null;
        assert.ok(bqTab, 'BigQuery tab trigger should render');

        await act(async () => {
          activateRadixTab(dom, bqTab);
        });
        await flushMicrotasks();

        assert.equal(fetchCalls.length, 1, 'tenant_admin should execute initial BigQuery fetch on tab switch');
        assert.equal(fetchCalls[0].url, '/api/analytics/bigquery');
        assert.equal(fetchCalls[0].headers.Authorization, 'Bearer unit-test-bearer-value');
        assert.equal(fetchCalls[0].headers['Content-Type'], 'application/json');

        const runBtn = container.querySelector('#run-bq-query-btn') as HTMLButtonElement | null;
        assert.ok(runBtn, 'Run Query Job button should render');
        assert.equal(runBtn.disabled, false, 'Run Query Job should be enabled for tenant_admin');

        const locateBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Locate on Map'),
        );
        assert.ok(locateBtn, 'Locate on Map button should render for row with valid coordinates');

        await act(async () => {
          locateBtn.click();
        });
        await flushMicrotasks();

        const loc = getLastLocation();
        assert.equal(loc.pathname, '/app/map', 'Locate on Map should navigate to /app/map');
        const resolved = resolveMapHandoff(loc.state);
        assert.equal(resolved.intent?.mode, 'camera');
        if (resolved.intent?.mode === 'camera') {
          assert.deepEqual(resolved.intent.center, [18.4628, -33.9416]);
        }
      },
    );
  });

  it('attaches Authorization: Bearer <token> for super_admin sessions on POST /api/analytics/bigquery', async () => {
    const fetchCalls: Array<{ url: string; headers: Record<string, string> }> = [];

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const rawHeaders = (init?.headers ?? {}) as Record<string, string>;
      fetchCalls.push({ url, headers: { ...rawHeaders } });
      return new Response(JSON.stringify({ rows: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await withAnalyticsDom(
      {
        role: 'super_admin',
        getIdToken: async () => 'super-admin-bearer-value',
        fetchImpl: mockFetch,
      },
      async ({ dom, container }) => {
        const bqTab = container.querySelector('#tab-bigquery-sql') as HTMLElement | null;
        assert.ok(bqTab, 'BigQuery tab trigger should render');

        await act(async () => {
          activateRadixTab(dom, bqTab);
        });
        await flushMicrotasks();

        assert.equal(fetchCalls.length, 1, 'super_admin should execute BigQuery fetch on tab switch');
        assert.equal(fetchCalls[0].url, '/api/analytics/bigquery');
        assert.equal(fetchCalls[0].headers.Authorization, 'Bearer super-admin-bearer-value');

        const runBtn = container.querySelector('#run-bq-query-btn') as HTMLButtonElement | null;
        assert.ok(runBtn, 'Run Query Job button should render');
        assert.equal(runBtn.disabled, false, 'Run Query Job should be enabled for super_admin');
      },
    );
  });

  it('suppresses BigQuery requests, disables Run Query Job, and displays inline role notice for standard_user', async () => {
    let bqFetchCount = 0;

    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/analytics/bigquery')) {
        bqFetchCount += 1;
      }
      return new Response(JSON.stringify({ rows: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    await withAnalyticsDom(
      {
        role: 'standard_user',
        getIdToken: async () => 'unit-test-bearer-value',
        fetchImpl: mockFetch,
      },
      async ({ dom, container }) => {
        const bqTab = container.querySelector('#tab-bigquery-sql') as HTMLElement | null;
        assert.ok(bqTab, 'BigQuery tab trigger should render');

        await act(async () => {
          activateRadixTab(dom, bqTab);
        });
        await flushMicrotasks();

        assert.equal(bqFetchCount, 0, 'standard_user switching to BigQuery tab must trigger zero BigQuery requests');

        const runBtn = container.querySelector('#run-bq-query-btn') as HTMLButtonElement | null;
        assert.ok(runBtn, 'Run Query Job button should render');
        assert.equal(runBtn.disabled, true, 'Run Query Job must be disabled for standard_user');

        const text = container.textContent ?? '';
        assert.match(
          text,
          /Workspace Administrator or Platform Administrator/i,
          'should show inline role notice explaining required admin role',
        );

        // Clicking a template button should also not trigger a BigQuery network call for standard_user
        const footprintBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('High-density Building Footprints'),
        );
        assert.ok(footprintBtn, 'SQL template selector button should render');
        await act(async () => {
          footprintBtn.click();
        });
        await flushMicrotasks();
        assert.equal(bqFetchCount, 0, 'clicking a SQL template as standard_user must trigger zero BigQuery requests');
      },
    );
  });

  it('routes the demo banner CTA to /app/map via React Router Link without referencing wcgp-1029', async () => {
    await withAnalyticsDom(
      { role: 'standard_user' },
      async ({ container, getLastLocation }) => {
        assert.equal(
          container.innerHTML.includes('wcgp-1029'),
          false,
          'AnalyticsPage must not reference hardcoded fixture wcgp-1029',
        );

        const bannerLink = Array.from(container.querySelectorAll('a')).find(
          (a) => a.getAttribute('href') === '/app/map',
        );
        assert.ok(bannerLink, 'demo banner should render a Link to /app/map');

        await act(async () => {
          bannerLink.click();
        });
        await flushMicrotasks();

        assert.equal(getLastLocation().pathname, '/app/map');
        assert.ok(container.querySelector('[data-testid="map-destination"]'));
      },
    );
  });

  it('relabels Local Parcel Studio preview controls, renders persistent no-execution disclaimer, and retains .py/.ipynb downloads', async () => {
    await withAnalyticsDom(
      { role: 'standard_user' },
      async ({ dom, container }) => {
        const pythonTab = container.querySelector('#tab-python-sandbox') as HTMLElement | null;
        assert.ok(pythonTab, 'Local Parcel Studio tab trigger should render');

        await act(async () => {
          activateRadixTab(dom, pythonTab);
        });
        await flushMicrotasks();

        const previewBtn = container.querySelector('#preview-sample-output-btn') as HTMLButtonElement | null;
        assert.ok(previewBtn, 'Preview Sample Output button should render');
        assert.match(previewBtn.textContent ?? '', /Preview Sample Output/);
        assert.doesNotMatch(container.textContent ?? '', /Trigger Sandbox Dry-Run/);

        const subTabBtn = container.querySelector('#python-subtab-terminal') as HTMLButtonElement | null;
        assert.ok(subTabBtn, 'Sample Output Preview sub-tab button should render');
        assert.match(subTabBtn.textContent ?? '', /Sample Output Preview \(No Local Execution\)/);
        assert.doesNotMatch(container.textContent ?? '', /Unix CLI Console/);

        // Download buttons remain present
        const buttonsText = Array.from(container.querySelectorAll('button')).map((b) => b.textContent ?? '');
        assert.ok(buttonsText.some((t) => t.includes('Download .py')), 'Download .py button should remain present');
        assert.ok(buttonsText.some((t) => t.includes('Notebook (.ipynb)')), 'Notebook (.ipynb) button should remain present');

        // Switch to Sample Output Preview sub-tab
        await act(async () => {
          subTabBtn.click();
        });
        await flushMicrotasks();

        const disclaimer = container.querySelector('[data-testid="sample-preview-disclaimer"]');
        assert.ok(disclaimer, 'persistent sample-only disclaimer banner should render');
        assert.match(disclaimer.textContent ?? '', /no Python code ran in your browser/i);
        assert.match(disclaimer.textContent ?? '', /\.py/i);
        assert.match(disclaimer.textContent ?? '', /\.ipynb/i);
        assert.match(container.textContent ?? '', /SAMPLE OUTPUT ONLY/);
      },
    );
  });
});

describe('AnalyticsPage pure helpers', () => {
  it('canRunBigQueryRole permits super_admin and tenant_admin and rejects standard_user/unknown', async () => {
    const { canRunBigQueryRole } = await import('@/pages/app/AnalyticsPage');
    assert.equal(canRunBigQueryRole('super_admin'), true);
    assert.equal(canRunBigQueryRole('tenant_admin'), true);
    assert.equal(canRunBigQueryRole('standard_user'), false);
    assert.equal(canRunBigQueryRole('STANDARD_USER'), false);
    assert.equal(canRunBigQueryRole('viewer'), false);
    assert.equal(canRunBigQueryRole(''), false);
    assert.equal(canRunBigQueryRole(null), false);
    assert.equal(canRunBigQueryRole(undefined), false);
  });

  it('buildBigQueryRowMapHandoff builds a valid camera handoff resolved by resolveMapHandoff and rejects Null Island', async () => {
    const { buildBigQueryRowMapHandoff } = await import('@/pages/app/AnalyticsPage');
    const valid = buildBigQueryRowMapHandoff({ lat: -33.9249, lng: 18.4241 });
    assert.ok(valid, 'should produce a MapNavigationState for valid Cape Town coordinates');

    const resolved = resolveMapHandoff(valid);
    assert.equal(resolved.intent?.mode, 'camera');
    if (resolved.intent?.mode === 'camera') {
      assert.deepEqual(resolved.intent.center, [18.4241, -33.9249]);
      assert.equal(resolved.intent.zoom, 16);
    }

    assert.equal(buildBigQueryRowMapHandoff({ lat: 0, lng: 0 }), null);
    assert.equal(buildBigQueryRowMapHandoff({ lat: Number.NaN, lng: 18.4241 }), null);
    assert.equal(buildBigQueryRowMapHandoff({}), null);
    assert.equal(buildBigQueryRowMapHandoff({ lat: null, lng: null }), null);
  });

  it('getSamplePreviewLines makes zero claims of writing CSV or local files across all templates', async () => {
    const { getSamplePreviewLines } = await import('@/pages/app/AnalyticsPage');
    const templates = ['buffer', 'zoning', 'regression', 'dimensions'];
    const forbiddenClaims = [
      /output written to/i,
      /written fair estimator/i,
      /model weights saved/i,
      /generated successfully\s*\([^)]+\.csv\)/i,
      /proximity_buffer_report\.csv/i,
      /zoning_hazards_audit\.csv/i,
    ];

    for (const tmpl of templates) {
      const lines = getSamplePreviewLines(tmpl, {
        bufferRadius: 500,
        zoningCode: 'SR1',
        priceLimit: 5000000,
      });
      assert.ok(lines.length > 0, `template ${tmpl} should return sample lines`);
      const combined = lines.map((l) => l.text).join('\n');
      assert.match(combined, /illustrative/i, `template ${tmpl} should clearly mark output as illustrative`);
      assert.match(combined, /download the \.py or \.ipynb/i, `template ${tmpl} should direct user to download scripts`);
      for (const pattern of forbiddenClaims) {
        assert.doesNotMatch(
          combined,
          pattern,
          `template ${tmpl} must not claim local file writes (${pattern})`,
        );
      }
    }
  });
});
