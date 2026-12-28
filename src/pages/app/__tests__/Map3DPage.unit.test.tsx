/**
 * ============================================================
 * FILE: src/pages/app/__tests__/Map3DPage.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for the upgraded Cape Town 3D Explorer (/app/map3d):
 *   verifies AWS Terrarium DEM terrain and OpenFreeMap 3D buildings in
 *   `mapStyle`, URL `?erf=` and `resolveMapHandoff` parcel handoff parsing,
 *   Null Island rejection, inline error handling, DMS 2015 zoning envelope
 *   statutory disclaimer rendering, setbacks toggle, and MassingSimulator
 *   expansion.
 *
 * RESPONSIBILITIES:
 *   - Verify `buildMap3DStyle` mounts `aws-terrarium` raster-dem and
 *     `openfreemap-buildings` fill-extrusion with render_height / render_min_height
 *   - Verify `resolveInitial3DParcelFromHandoff` parses `buildParcelFocusHandoff`,
 *     `?erf=` query parameters, camera handoffs, and rejects Null Island [0, 0]
 *   - Verify `Map3DPage` resolves `?erf=` via `resolveParcelFn`, renders the
 *     active parcel card, ESTIMATE / DMS_STATUTORY_DISCLAIMER, setbacks toggle,
 *     and expandable `MassingSimulator`
 *   - Verify `Map3DPage` focuses a `buildParcelFocusHandoff` parcel directly
 *     without falling back to synthetic demo fixtures
 *   - Verify unknown Erf search renders an inline error alert without resetting
 *     camera coordinates to Null Island
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite registered in package.json under `test:unit` and
 *   auto-discovered by `npm run test:discover`.
 *
 * DEPENDENCIES:
 *   - node:module, node:test, node:assert/strict, react, react-dom/client, jsdom
 *   - ../Map3DPage, @/lib/mapNavigationState, @/services/ZoningEnvelopeMassingService
 * ============================================================
 */

import { register } from 'node:module';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { buildParcelFocusHandoff } from '@/lib/mapNavigationState';
import { DMS_STATUTORY_DISCLAIMER } from '@/services/ZoningEnvelopeMassingService';
import type { ResolvedStatutoryParcel } from '@/source_connectors/cctOpenDataClient';
import type { ParcelRecord } from '@/types/domain';

const CSS_STUB_LOADER =
  'data:text/javascript,' +
  encodeURIComponent(
    'export async function load(url, context, nextLoad) {' +
      '  if (url.endsWith(".css")) {' +
      '    return { format: "module", shortCircuit: true, source: "export default {};" };' +
      '  }' +
      '  return nextLoad(url, context);' +
      '}',
  );

register(CSS_STUB_LOADER);

const SAMPLE_POLYGON: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.412, -33.922],
      [18.4124, -33.922],
      [18.4124, -33.9216],
      [18.412, -33.9216],
      [18.412, -33.922],
    ],
  ],
};

const SAMPLE_LIVE_RESOLVED: ResolvedStatutoryParcel = {
  parcelId: 'cct-987654',
  erfNumber: '1423',
  sg26Code: 'C0160007000142300000',
  suburb: 'BO-KAAP',
  municipality: 'City of Cape Town',
  address: '42A WALE STREET, BO-KAAP',
  zoningCode: 'GR4',
  zoningDescription: 'General Residential 4 (GR4)',
  extentM2: 620,
  municipalValuationZar: null,
  coordinates: [18.4122, -33.9218],
  center: { lng: 18.4122, lat: -33.9218 },
  geometry: SAMPLE_POLYGON,
  provenance: 'live-cadastre',
  isDemoFixture: false,
  sourceLabel: 'City of Cape Town Open Data Portal (Live Cadastre)',
};

const SAMPLE_HANDOFF_PARCEL: ParcelRecord = {
  id: 'cct-554433',
  erfNumber: '8821',
  suburb: 'Sea Point',
  allotmentArea: 'Sea Point',
  address: '15 Main Road, Sea Point',
  zoning: 'MU2',
  areaSqm: 780,
  center: { lng: 18.3892, lat: -33.9168 },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [18.389, -33.917],
        [18.3894, -33.917],
        [18.3894, -33.9166],
        [18.389, -33.9166],
        [18.389, -33.917],
      ],
    ],
  },
  provenance: {
    sourceId: 'cct-parcels',
    sourceName: 'City of Cape Town Open Data Portal',
    recordId: 'cct-554433',
    geometryType: 'Polygon',
    fetchedAt: '2026-12-27T00:00:00Z',
    verifiedAt: '2026-12-27T00:00:00Z',
    verificationStatus: 'verified-source-record',
    displayMode: 'live-cadastre',
  },
};

interface DomHarness {
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map3d',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const h: DomHarness = {
    container,
    mount: async (element) => {
      await act(async () => {
        root.render(element);
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };

  try {
    await fn(h);
  } finally {
    await h.unmount().catch(() => {});
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.getComputedStyle = prev.getComputedStyle;
    g.HTMLElement = prev.HTMLElement;
    g.Node = prev.Node;
    dom.window.close();
  }
}

async function renderMap3DWithProviders(options: {
  initialEntries: Array<string | { pathname: string; search?: string; state?: unknown }>;
  resolveParcelFn?: typeof import('@/source_connectors/cctOpenDataClient').resolveParcelByErf;
}) {
  const [{ Map3DPage }, { ProfileContext }, { WorkspaceContext }, { AuthContext }, { MemoryRouter }] =
    await Promise.all([
      import('../Map3DPage'),
      import('@/contexts/useProfile'),
      import('@/contexts/WorkspaceContext'),
      import('@/contexts/AuthContext'),
      import('react-router'),
    ]);

  const authValue = {
    user: { uid: 'std-user-1', email: 'planner@capewise.co.za' } as never,
    claims: { role: 'standard_user' },
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({} as never),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => true,
    role: 'standard_user',
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };

  const profileValue = {
    profile: {
      uid: 'std-user-1',
      fullName: 'Urban Planner',
      role: 'standard_user',
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      defaultZoom: 14,
      defaultBasemap: 'hybrid',
      theme: 'dark-intelligence',
    },
    loading: false,
    error: null,
    updateProfile: async () => {},
    isAdmin: false,
    isSuperAdmin: false,
    isTenantAdmin: false,
    browseMode: 'general' as const,
    toggleBrowseMode: () => {},
    setBrowseMode: () => {},
  };

  const workspaceValue = {
    activeProject: null,
    setActiveProjectId: () => {},
    isLoading: false,
    exportProjectGeoJSON: () => {},
    activeTenantId: null,
    setActiveTenantId: () => {},
    updateProject: async () => {},
  };

  return React.createElement(
    MemoryRouter,
    { initialEntries: options.initialEntries },
    React.createElement(
      AuthContext.Provider,
      { value: authValue },
      React.createElement(
        WorkspaceContext.Provider,
        { value: workspaceValue },
        React.createElement(
          ProfileContext.Provider,
          { value: profileValue },
          React.createElement(Map3DPage, { resolveParcelFn: options.resolveParcelFn }),
        ),
      ),
    ),
  );
}

describe('Map3DPage mapStyle, handoff parsing, and parcel massing', () => {
  it('mounts aws-terrarium DEM source and openfreemap-buildings 3D fill-extrusion layer in mapStyle', async () => {
    const { buildMap3DStyle } = await import('../Map3DPage');

    const defaultStyle = buildMap3DStyle({ mapMode: 'HYBRID', showBuildings: true });
    assert.ok(defaultStyle.sources['aws-terrarium'], 'aws-terrarium source must be present');
    assert.equal(defaultStyle.sources['aws-terrarium'].type, 'raster-dem');
    assert.equal(defaultStyle.sources['aws-terrarium'].encoding, 'terrarium');
    assert.ok(
      defaultStyle.sources['aws-terrarium'].tiles[0].includes('s3.amazonaws.com/elevation-tiles-prod/terrarium'),
      'aws-terrarium must use AWS Terrarium DEM tiles',
    );

    assert.ok(defaultStyle.sources['openfreemap-buildings'], 'openfreemap-buildings source must be present');
    assert.equal(defaultStyle.sources['openfreemap-buildings'].type, 'vector');
    assert.equal(defaultStyle.sources['openfreemap-buildings'].url, 'https://tiles.openfreemap.org/planet');

    const buildingLayer = defaultStyle.layers.find((l) => l.id === 'openfreemap-buildings-3d');
    assert.ok(buildingLayer, 'openfreemap-buildings-3d fill-extrusion layer must be mounted by default');
    assert.equal(buildingLayer.type, 'fill-extrusion');
    assert.equal(buildingLayer.source, 'openfreemap-buildings');
    assert.equal(buildingLayer['source-layer'], 'building');
    assert.deepEqual(buildingLayer.paint['fill-extrusion-height'], ['get', 'render_height']);
    assert.deepEqual(buildingLayer.paint['fill-extrusion-base'], ['get', 'render_min_height']);

    const withoutBuildings = buildMap3DStyle({ mapMode: 'SATELLITE', showBuildings: false });
    assert.equal(
      withoutBuildings.layers.some((l) => l.id === 'openfreemap-buildings-3d'),
      false,
      '3D building layer should omit when showBuildings is false',
    );
    assert.equal(
      withoutBuildings.layers.some((l) => l.id === 'carto-labels-layer'),
      false,
      'Hybrid labels should omit in SATELLITE mode',
    );
  });

  it('parses buildParcelFocusHandoff, ?erf= URL query, and rejects Null Island [0, 0]', async () => {
    const { resolveInitial3DParcelFromHandoff, buildFallbackFootprintPolygon } = await import('../Map3DPage');

    const handoffState = buildParcelFocusHandoff({
      parcel: SAMPLE_HANDOFF_PARCEL,
      targetCoordinates: [18.3892, -33.9168],
    });
    const fromState = resolveInitial3DParcelFromHandoff(handoffState, new URLSearchParams('erf=8821'));
    assert.equal(fromState.kind, 'focus_parcel');
    if (fromState.kind === 'focus_parcel') {
      assert.equal(fromState.parcel.erfNumber, '8821');
      assert.equal(fromState.parcel.zoningCode, 'MU2');
      assert.equal(fromState.parcel.isDemoFixture, false);
      assert.deepEqual(fromState.parcel.center, [18.3892, -33.9168]);
    }

    const fromQuery = resolveInitial3DParcelFromHandoff(null, new URLSearchParams('erf=Erf%201423'));
    assert.deepEqual(fromQuery, { kind: 'lookup_erf', erfNumber: '1423' });

    const nullIslandState = {
      mapHandoff: {
        mode: 'camera',
        center: [0, 0],
      },
    };
    const rejected = resolveInitial3DParcelFromHandoff(nullIslandState, new URLSearchParams());
    assert.deepEqual(rejected, { kind: 'none' }, 'Null Island camera handoff must be rejected');

    assert.throws(
      () => buildFallbackFootprintPolygon([0, 0], 500),
      /Invalid WGS84 coordinates/,
      'Fallback footprint builder must reject Null Island [0, 0]',
    );
  });

  it('resolves ?erf= query on mount, renders ESTIMATE disclaimer, setbacks toggle, and expands MassingSimulator', async () => {
    const lookups: string[] = [];
    const mockResolve = async (query: string) => {
      lookups.push(query);
      return SAMPLE_LIVE_RESOLVED;
    };

    const element = await renderMap3DWithProviders({
      initialEntries: ['/app/map3d?erf=1423'],
      resolveParcelFn: mockResolve,
    });

    await withDom(async ({ container, mount }) => {
      await mount(element);
      // Flush async lookup microtasks
      await act(async () => {
        await Promise.resolve();
      });

      assert.deepEqual(lookups, ['1423']);
      const parcelCard = container.querySelector('[data-testid="map3d-active-parcel-card"]');
      assert.ok(parcelCard, 'Active parcel card should render after ?erf= resolves');
      assert.ok(parcelCard.textContent?.includes('ERF 1423'));
      assert.ok(parcelCard.textContent?.includes('GR4'));
      assert.ok(parcelCard.textContent?.includes('LIVE CADASTRE'));

      const disclaimer = container.querySelector('[data-testid="map3d-statutory-disclaimer"]');
      assert.ok(disclaimer, 'Statutory disclaimer must render when zoning envelope is active');
      assert.ok(disclaimer.textContent?.includes('ESTIMATE · NON-STATUTORY'));
      assert.ok(disclaimer.textContent?.includes(DMS_STATUTORY_DISCLAIMER));

      const setbacksBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Apply Statutory Setbacks'),
      );
      assert.ok(setbacksBtn, 'Statutory setbacks toggle should render');
      await act(async () => {
        setbacksBtn.click();
      });
      assert.equal(setbacksBtn.getAttribute('aria-pressed'), 'true');

      const simBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Massing Simulator'),
      );
      assert.ok(simBtn, 'Massing Simulator toggle button should render');
      await act(async () => {
        simBtn.click();
      });
      assert.ok(
        container.textContent?.includes('3D Development Massing Simulator'),
        'MassingSimulator should expand when toggled',
      );
    });
  });

  it('focuses parcel directly from buildParcelFocusHandoff without synthetic demo fallback', async () => {
    let lookupCalls = 0;
    const mockResolve = async () => {
      lookupCalls += 1;
      return null;
    };

    const handoffState = buildParcelFocusHandoff({
      parcel: SAMPLE_HANDOFF_PARCEL,
      targetCoordinates: [18.3892, -33.9168],
    });

    const element = await renderMap3DWithProviders({
      initialEntries: [{ pathname: '/app/map3d', search: '?erf=8821', state: handoffState }],
      resolveParcelFn: mockResolve,
    });

    await withDom(async ({ container, mount }) => {
      await mount(element);
      await act(async () => {
        await Promise.resolve();
      });

      assert.equal(lookupCalls, 0, 'Direct focus_parcel handoff should not re-fetch or fall back to demo fixtures');
      const parcelCard = container.querySelector('[data-testid="map3d-active-parcel-card"]');
      assert.ok(parcelCard, 'Handed-off parcel card should render immediately');
      assert.ok(parcelCard.textContent?.includes('ERF 8821'));
      assert.ok(parcelCard.textContent?.includes('MU2'));
      assert.ok(parcelCard.textContent?.includes('LIVE CADASTRE'));
      assert.equal(parcelCard.textContent?.includes('DEMO FIXTURE'), false);
    });
  });

  it('shows inline error alert on unknown Erf lookup without crashing or resetting to Null Island', async () => {
    const mockResolve = async () => null;

    const element = await renderMap3DWithProviders({
      initialEntries: ['/app/map3d?erf=99999999'],
      resolveParcelFn: mockResolve,
    });

    await withDom(async ({ container, mount }) => {
      await mount(element);
      await act(async () => {
        await Promise.resolve();
      });

      const alertEl = container.querySelector('[role="alert"]');
      assert.ok(alertEl, 'Inline error alert should render when Erf lookup returns null');
      assert.ok(alertEl.textContent?.includes('99999999'));
      assert.equal(
        container.querySelector('[data-testid="map3d-active-parcel-card"]'),
        null,
        'No active parcel card should render for an unresolved Erf',
      );
    });
  });
});
