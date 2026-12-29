/**
 * ============================================================
 * FILE: src/pages/app/__tests__/AnalyticsPage.unit.test.tsx
 * PURPOSE:
 *   Unit and DOM integration tests for AnalyticsPage BigQuery bearer auth,
 *   canonical lowercase role gating, React Router map camera handoff,
 *   BigQuery CSV export, demo banner routing, and retirement of the
 *   simulated Python CLI console.
 *
 * RESPONSIBILITIES:
 *   - Verify canonical lowercase role gating via normalizeRole
 *   - Verify Authorization: Bearer <token> attachment and missing/401 recovery
 *   - Verify standard_user triggers zero BigQuery requests on tab switch or template click
 *   - Verify Locate on Map navigates to /app/map with buildCameraHandoff state
 *   - Verify demo seed banner links to /app/map via React Router without wcgp-1029
 *   - Verify Local Parcel Studio omits Unix CLI Console / Trigger Sandbox Dry-Run
 *   - Verify Export Results (CSV) downloads valid CSV matching returned rows
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite run in `npm run test:unit` and `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - canRunBigQueryAnalytics, buildBigQueryAuthHeaders, buildBigQueryRowMapHandoff,
 *     serializeBigQueryRowsToCsv, AnalyticsPage
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom
 *   - react, react-dom/client, react-router
 *   - @/pages/app/AnalyticsPage, @/lib/mapNavigationState, @/contexts/useProfile
 *
 * DATA FLOW:
 *   Input: Mock ProfileContext, getIdToken, fetch, URL.createObjectURL, DOM events
 *   Output: Verified network headers, router navigation state, CSV blob payload, DOM state
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to cover BigQuery auth, role gating, map handoff, CSV export,
 *     demo banner routing, and Local Parcel Studio cleanup.
 * ============================================================
 */

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { resolveMapHandoff } from '@/lib/mapNavigationState';
import type { BigQueryResultRow } from '@/pages/app/AnalyticsPage';
import type { ProfileContextValue, UserProfile } from '@/contexts/useProfile';

const ANALYTICS_PAGE_PATH = path.resolve(process.cwd(), 'src/pages/app/AnalyticsPage.tsx');

const SAMPLE_BQ_ROWS: BigQueryResultRow[] = [
  {
    osm_id: '42398402',
    name: 'Cape Town Station Hub, CBD',
    amenity: 'transit_station',
    geom: 'POINT(18.4241 -33.9249)',
    lat: -33.9249,
    lng: 18.4241,
    feature_type: 'Rail/Bus Interchange',
  },
  {
    osm_id: '90842031',
    name: 'Groote Schuur "Academic" Hospital',
    amenity: 'hospital',
    geom: 'POINT(18.4622 -33.9412)',
    lat: -33.9412,
    lng: 18.4622,
    feature_type: 'Hospital',
  },
];

function makeProfileContext(role: string): ProfileContextValue {
  const profile: UserProfile = {
    uid: 'test-uid-1',
    fullName: 'Test Analyst',
    role,
    tenantId: 'tenant-1',
    defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
    defaultZoom: 14,
    defaultBasemap: 'hybrid',
    theme: 'light',
  };
  return {
    profile,
    loading: false,
    error: null,
    updateProfile: async () => {},
    isAdmin: role === 'super_admin' || role === 'tenant_admin',
    isSuperAdmin: role === 'super_admin',
    isTenantAdmin: role === 'tenant_admin',
    browseMode: 'admin',
    toggleBrowseMode: () => {},
    setBrowseMode: () => {},
  };
}

interface CapturedMapNavigation {
  pathname: string;
  state: unknown;
}

interface DomHarness {
  doc: Document;
  mountPage: (options: {
    role: string;
    getIdToken?: () => Promise<string | null>;
  }) => Promise<{ getMapNavigations: () => CapturedMapNavigation[] }>;
  click: (el: Element | null) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/analytics',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    Event: g.Event,
    EventTarget: g.EventTarget,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    PointerEvent: g.PointerEvent,
    MutationObserver: g.MutationObserver,
    localStorage: g.localStorage,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    ResizeObserver: g.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.EventTarget = dom.window.EventTarget;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.localStorage = dom.window.localStorage;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  (dom.window as unknown as Record<string, unknown>).ResizeObserver = MockResizeObserver;
  g.ResizeObserver = MockResizeObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter, Route, Routes, useLocation } = await import('react-router');
  const { ProfileContext } = await import('@/contexts/useProfile');
  const { AnalyticsPage } = await import('@/pages/app/AnalyticsPage');

  let root: ReturnType<typeof createRoot> | null = null;

  const harness: DomHarness = {
    doc: dom.window.document,
    mountPage: async ({ role, getIdToken }) => {
      const navigations: CapturedMapNavigation[] = [];

      const MapProbe: React.FC = () => {
        const loc = useLocation();
        React.useEffect(() => {
          navigations.push({ pathname: loc.pathname, state: loc.state });
        }, [loc.pathname, loc.state]);
        return React.createElement('div', { id: 'map-probe' }, 'Map Destination');
      };

      const container = dom.window.document.getElementById('app')!;
      root = createRoot(container);

      await React.act(async () => {
        root!.render(
          React.createElement(
            ProfileContext.Provider,
            { value: makeProfileContext(role) },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/analytics'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/analytics',
                  element: React.createElement(AnalyticsPage, { getIdToken }),
                }),
                React.createElement(Route, {
                  path: '/app/map',
                  element: React.createElement(MapProbe),
                }),
              ),
            ),
          ),
        );
      });

      return { getMapNavigations: () => navigations };
    },
    click: async (el) => {
      assert.ok(el, 'Expected element to exist before clicking');
      await React.act(async () => {
        if (el.getAttribute('role') === 'tab') {
          el.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
        } else {
          el.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
        }
        await Promise.resolve();
        await new Promise((r) => setTimeout(r, 0));
      });
    },
    unmount: async () => {
      if (root) {
        await React.act(async () => {
          root!.unmount();
        });
        root = null;
      }
    },
  };

  try {
    await fn(harness);
  } catch (err: unknown) {
    if (err instanceof AggregateError && Array.isArray(err.errors) && err.errors.length > 0) {
      throw err.errors[0];
    }
    throw err;
  } finally {
    await harness.unmount();
    dom.window.close();
    Object.assign(g, prev);
  }
}

describe('AnalyticsPage interactive flows', () => {
  it('standard_user triggers zero BigQuery requests on tab switch, disables Run Query Job, and sees inline role notice', async () => {
    const bqFetchCalls: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/suburbs')) {
        return new Response(JSON.stringify({ suburbs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/analytics/bigquery')) {
        bqFetchCalls.push(url);
      }
      return new Response(JSON.stringify({ rows: [] }), { status: 200 });
    }) as typeof fetch;

    try {
      await withDom(async (h) => {
        await h.mountPage({
          role: 'standard_user',
          getIdToken: async () => 'should-never-be-used',
        });

        await h.click(h.doc.getElementById('tab-bigquery-sql'));

        assert.equal(bqFetchCalls.length, 0, 'standard_user must trigger zero BigQuery requests on tab switch');

        const runBtn = h.doc.getElementById('run-bq-query-btn') as HTMLButtonElement | null;
        assert.ok(runBtn, 'Run Query Job button should render');
        assert.equal(runBtn.disabled, true, 'Run Query Job must be disabled for standard_user');

        const notice = h.doc.getElementById('bq-role-access-notice');
        assert.ok(notice, 'Inline role access notice should render for standard_user');
        assert.ok(
          notice.textContent?.includes('Workspace Administrator'),
          'Notice should explain required admin role in plain language',
        );

        // Clicking a template button should preview the template without issuing a network call
        await h.click(h.doc.getElementById('bq-template-btn-1'));
        assert.equal(bqFetchCalls.length, 0, 'Template click must not call /api/analytics/bigquery for standard_user');
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('tenant_admin attaches Bearer token, renders rows, exports CSV via downloadBlob, and locates row on /app/map', async () => {
    const bqRequests: Array<{ url: string; headers: Record<string, string> }> = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/suburbs')) {
        return new Response(JSON.stringify({ suburbs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (url.includes('/api/analytics/bigquery')) {
        bqRequests.push({ url, headers });
      }
      return new Response(
        JSON.stringify({ rows: SAMPLE_BQ_ROWS, simulated: true }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const capturedBlobs: Blob[] = [];
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = ((blob: Blob) => {
      capturedBlobs.push(blob);
      return 'blob:test-bq-csv';
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;

    try {
      await withDom(async (h) => {
        const gisHighlightEvents: Event[] = [];
        h.doc.defaultView?.addEventListener('gis:highlight', (evt) => gisHighlightEvents.push(evt));

        const { getMapNavigations } = await h.mountPage({
          role: 'tenant_admin',
          getIdToken: async () => 'valid-firebase-id-token',
        });

        await h.click(h.doc.getElementById('tab-bigquery-sql'));

        assert.equal(bqRequests.length, 1, 'Should issue one BigQuery request on tab switch for tenant_admin');
        assert.equal(bqRequests[0].url, '/api/analytics/bigquery');
        assert.equal(
          bqRequests[0].headers.Authorization,
          'Bearer valid-firebase-id-token',
          'Must attach Authorization: Bearer <token> header',
        );

        assert.ok(h.doc.body.textContent?.includes('Cape Town Station Hub, CBD'));

        // Export Results (CSV)
        const exportBtn = h.doc.getElementById('export-bq-results-csv-btn') as HTMLButtonElement | null;
        assert.ok(exportBtn && !exportBtn.disabled, 'Export Results (CSV) button should be enabled');
        await h.click(exportBtn);

        assert.equal(capturedBlobs.length, 1, 'Clicking Export Results (CSV) should create one Blob download');
        const csvText = await capturedBlobs[0].text();
        assert.ok(csvText.startsWith('osm_id,name,feature_type,amenity,lat,lng,geom\n'));
        assert.ok(csvText.includes('"Cape Town Station Hub, CBD"'));

        // Locate on Map navigates via React Router with buildCameraHandoff state
        const locateButtons = Array.from(h.doc.querySelectorAll('button')).filter(
          (btn) => btn.textContent?.trim() === 'Locate on Map',
        );
        assert.equal(locateButtons.length, 2, 'Should render Locate on Map for both valid coordinate rows');

        await h.click(locateButtons[0]);

        assert.equal(gisHighlightEvents.length, 0, 'Must not dispatch legacy gis:highlight window event');
        const navs = getMapNavigations();
        assert.equal(navs.length, 1, 'Should navigate to /app/map');
        assert.equal(navs[0].pathname, '/app/map');
        const resolved = resolveMapHandoff(navs[0].state);
        assert.ok(resolved.intent && resolved.intent.mode === 'camera');
        if (resolved.intent && resolved.intent.mode === 'camera') {
          assert.deepEqual(resolved.intent.center, [18.4241, -33.9249]);
        }
      });
    } finally {
      globalThis.fetch = originalFetch;
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });

  it('surfaces a clear recovery message when ID token is missing and skips unauthenticated fetch', async () => {
    let bqFetchCount = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/suburbs')) {
        return new Response(JSON.stringify({ suburbs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/analytics/bigquery')) {
        bqFetchCount += 1;
      }
      return new Response('{}', { status: 401 });
    }) as typeof fetch;

    try {
      await withDom(async (h) => {
        await h.mountPage({
          role: 'super_admin',
          getIdToken: async () => null,
        });

        await h.click(h.doc.getElementById('tab-bigquery-sql'));

        assert.equal(bqFetchCount, 0, 'Must not call /api/analytics/bigquery when ID token is missing');
        assert.ok(
          h.doc.body.textContent?.includes('Please sign in again'),
          'Should show clear session recovery guidance',
        );
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('routes demo seed banner CTA to /app/map via React Router Link and keeps Local Parcel Studio focused on real exports', async () => {
    await withDom(async (h) => {
      const { getMapNavigations } = await h.mountPage({
        role: 'standard_user',
      });

      const bannerLink = Array.from(h.doc.querySelectorAll('a')).find(
        (a) => a.getAttribute('href') === '/app/map',
      );
      assert.ok(bannerLink, 'Demo banner CTA should link to /app/map');
      assert.ok(!h.doc.body.innerHTML.includes('wcgp-1029'), 'Must not reference wcgp-1029');

      // Switch to Local Parcel Studio tab and verify no fake CLI controls exist
      await h.click(h.doc.getElementById('tab-python-sandbox'));
      const pythonText = h.doc.body.textContent ?? '';
      assert.ok(pythonText.includes('Download .py'), 'Should render Download .py control');
      assert.ok(pythonText.includes('Notebook (.ipynb)'), 'Should render Notebook (.ipynb) control');
      assert.ok(pythonText.includes('Generated Python Script'), 'Should render Generated Python Script preview');
      assert.ok(!pythonText.includes('Unix CLI Console'), 'Must not render Unix CLI Console');
      assert.ok(!pythonText.includes('Trigger Sandbox Dry-Run'), 'Must not render Trigger Sandbox Dry-Run');

      // Click demo banner link to verify client-side React Router navigation to /app/map
      await h.click(bannerLink);
      const navs = getMapNavigations();
      assert.equal(navs.length, 1);
      assert.equal(navs[0].pathname, '/app/map');
    });
  });
});

describe('AnalyticsPage pure helpers', () => {
  it('canRunBigQueryAnalytics enforces canonical lowercase roles via normalizeRole', async () => {
    const { canRunBigQueryAnalytics } = await import('@/pages/app/AnalyticsPage');
    assert.equal(canRunBigQueryAnalytics('super_admin'), true);
    assert.equal(canRunBigQueryAnalytics('tenant_admin'), true);
    assert.equal(canRunBigQueryAnalytics('TENANT_ADMIN'), true);
    assert.equal(canRunBigQueryAnalytics('standard_user'), false);
    assert.equal(canRunBigQueryAnalytics('STANDARD_USER'), false);
    assert.equal(canRunBigQueryAnalytics('analyst'), false);
    assert.equal(canRunBigQueryAnalytics('viewer'), false);
    assert.equal(canRunBigQueryAnalytics(undefined), false);
    assert.equal(canRunBigQueryAnalytics(null), false);
  });

  it('buildBigQueryAuthHeaders returns Bearer header or null when token is absent/rejected', async () => {
    const { buildBigQueryAuthHeaders } = await import('@/pages/app/AnalyticsPage');
    assert.deepEqual(
      await buildBigQueryAuthHeaders(async () => 'firebase-jwt-123'),
      { Authorization: 'Bearer firebase-jwt-123' },
    );
    assert.equal(await buildBigQueryAuthHeaders(async () => ''), null);
    assert.equal(await buildBigQueryAuthHeaders(async () => null), null);
    assert.equal(
      await buildBigQueryAuthHeaders(async () => {
        throw new Error('token expired');
      }),
      null,
    );
  });

  it('buildBigQueryRowMapHandoff produces EPSG:4326 camera handoff state resolved by resolveMapHandoff', async () => {
    const { buildBigQueryRowMapHandoff } = await import('@/pages/app/AnalyticsPage');
    const state = buildBigQueryRowMapHandoff({ lng: 18.4241, lat: -33.9249 });
    assert.ok(state, 'Should build camera handoff for valid Cape Town coordinates');

    const resolved = resolveMapHandoff(state);
    assert.ok(resolved.intent, 'resolveMapHandoff should resolve camera intent');
    assert.equal(resolved.intent.mode, 'camera');
    if (resolved.intent.mode === 'camera') {
      assert.deepEqual(resolved.intent.center, [18.4241, -33.9249]);
      assert.equal(resolved.intent.zoom, 16);
    }

    assert.equal(buildBigQueryRowMapHandoff({ lng: 0, lat: 0 }), null, 'Must reject Null Island [0, 0]');
    assert.equal(buildBigQueryRowMapHandoff({ lng: null, lat: -33.9 }), null);
    assert.equal(buildBigQueryRowMapHandoff({ lng: 220, lat: -33.9 }), null);
  });

  it('serializeBigQueryRowsToCsv outputs valid escaped CSV with deterministic headers', async () => {
    const { serializeBigQueryRowsToCsv } = await import('@/pages/app/AnalyticsPage');
    assert.equal(serializeBigQueryRowsToCsv([]), '');

    const csv = serializeBigQueryRowsToCsv(SAMPLE_BQ_ROWS);
    const lines = csv.split('\n');
    assert.equal(lines.length, 3);
    assert.equal(lines[0], 'osm_id,name,feature_type,amenity,lat,lng,geom');
    assert.equal(
      lines[1],
      '42398402,"Cape Town Station Hub, CBD",Rail/Bus Interchange,transit_station,-33.9249,18.4241,POINT(18.4241 -33.9249)',
    );
    assert.equal(
      lines[2],
      '90842031,"Groote Schuur ""Academic"" Hospital",Hospital,hospital,-33.9412,18.4622,POINT(18.4622 -33.9412)',
    );
  });

  it('source code contains no simulated Python CLI console, gis:highlight dispatch, or wcgp-1029 anchor', () => {
    const source = fs.readFileSync(ANALYTICS_PAGE_PATH, 'utf8');
    assert.ok(!source.includes('runTerminalSimulation'), 'runTerminalSimulation must be removed');
    assert.ok(!source.includes('Unix CLI Console'), 'Unix CLI Console sub-tab must be removed');
    assert.ok(!source.includes('Trigger Sandbox Dry-Run'), 'Trigger Sandbox Dry-Run button must be removed');
    assert.ok(!source.includes('LOCAL ENGINE SIMULATOR'), 'Simulated terminal banner must be removed');
    assert.ok(!source.includes("new CustomEvent('gis:highlight'"), 'Dead gis:highlight window event dispatch must be removed');
    assert.ok(!source.includes('/app/parcel/wcgp-1029'), 'Hardcoded wcgp-1029 anchor must be removed');
    assert.ok(!source.includes("'STANDARD_USER'"), 'Uppercase STANDARD_USER role check must be removed');
  });
});

after(async () => {
  try {
    const [{ terminate }, { db }] = await Promise.all([
      import('firebase/firestore'),
      import('@/lib/firebase'),
    ]);
    await terminate(db);
  } catch {
    // Ignore if Firestore was never initialized.
  }
});
