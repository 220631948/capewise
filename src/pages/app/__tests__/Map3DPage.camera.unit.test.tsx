/**
 * ============================================================
 * FILE: src/pages/app/__tests__/Map3DPage.camera.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying Map3DPage drives the 3D MapLibre camera through
 *   imperative MapRef transitions (flyTo for hotspots, easeTo for zoom and
 *   rotation), respects prefers-reduced-motion, removes controlled pitch/bearing
 *   props, and mounts an explicit compact AttributionControl.
 *
 * RESPONSIBILITIES:
 *   - Register a Node ESM loader stub for `.css` and `react-map-gl/maplibre`
 *   - Verify clicking each of the 5 curated hotspots invokes flyTo with the
 *     landmark's [lng, lat], zoom, pitch, and bearing
 *   - Verify Zoom In / Zoom Out invoke easeTo with clamped zoom deltas without
 *     mutating camera pitch
 *   - Verify Rotate Counter-Clockwise / Clockwise invoke easeTo with bearing
 *     steps without resetting center or zoom
 *   - Verify prefers-reduced-motion: reduce passes duration: 0 to flyTo/easeTo
 *   - Verify Map receives attributionControl={false} and mounts compact AttributionControl
 *
 * ARCHITECTURE ROLE:
 *   Node test runner unit suite registered in package.json under `test:unit`.
 *
 * KEY ELEMENTS:
 *   - registerHooks: synchronous Node ESM hooks intercepting CSS and react-map-gl/maplibre
 *   - withDom: jsdom + WebGL2 stub + createRoot + act harness
 *
 * DEPENDENCIES:
 *   - node:module, node:test, node:assert/strict, react, react-dom/client, jsdom
 *   - ../Map3DPage, @/contexts/useProfile, @/contexts/WorkspaceContext, @/contexts/AuthContext
 * ============================================================
 */

import { registerHooks } from 'node:module';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

interface MapSpyState {
  mapProps: Record<string, unknown> | null;
  attributionProps: Record<string, unknown> | null;
  flyToCalls: Array<Record<string, unknown>>;
  easeToCalls: Array<Record<string, unknown>>;
  zoom: number;
  bearing: number;
}

const SPY_KEY = '__MAP3D_CAMERA_TEST_SPY__';
const MOCK_MAP_URL = new URL('./__mock_react_map_gl__.mjs', import.meta.url).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'react-map-gl/maplibre') {
      return { url: MOCK_MAP_URL, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: 'export default {};' };
    }
    if (url === MOCK_MAP_URL) {
      return {
        format: 'module',
        shortCircuit: true,
        source: `
          import React, { forwardRef, useImperativeHandle } from 'react';
          const getSpy = () => globalThis['${SPY_KEY}'];
          const MockMap = forwardRef(function MockMap(props, ref) {
            const spy = getSpy();
            if (spy) {
              spy.mapProps = props;
            }
            useImperativeHandle(ref, () => ({
              flyTo: (opts) => {
                const s = getSpy();
                if (s) {
                  s.flyToCalls.push(opts);
                  if (typeof opts?.zoom === 'number') s.zoom = opts.zoom;
                  if (typeof opts?.bearing === 'number') s.bearing = opts.bearing;
                }
              },
              easeTo: (opts) => {
                const s = getSpy();
                if (s) {
                  s.easeToCalls.push(opts);
                  if (typeof opts?.zoom === 'number') s.zoom = opts.zoom;
                  if (typeof opts?.bearing === 'number') s.bearing = opts.bearing;
                }
              },
              getZoom: () => getSpy()?.zoom ?? 14.5,
              getBearing: () => getSpy()?.bearing ?? 0,
            }));
            return React.createElement('div', { 'data-testid': 'mock-maplibre-map' }, props.children);
          });
          export function AttributionControl(props) {
            const spy = getSpy();
            if (spy) {
              spy.attributionProps = props;
            }
            return React.createElement('div', { 'data-testid': 'mock-attribution-control' });
          }
          export function Source(props) {
            return React.createElement('div', { 'data-testid': 'mock-source', 'data-source-id': props.id }, props.children);
          }
          export function Layer(props) {
            return React.createElement('div', { 'data-testid': 'mock-layer', 'data-layer-id': props.id });
          }
          export default MockMap;
        `,
      };
    }
    return nextLoad(url, context);
  },
});

interface DomHarness {
  container: HTMLElement;
  spy: MapSpyState;
  setReducedMotion: (matches: boolean) => void;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map3d',
  });

  let reducedMotion = false;
  Object.defineProperty(dom.window, 'WebGL2RenderingContext', {
    configurable: true,
    value: function WebGL2RenderingContext() {},
  });
  Object.defineProperty(dom.window.HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: (type: string) => (type === 'webgl2' ? {} : null),
  });
  Object.defineProperty(dom.window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: query.includes('prefers-reduced-motion: reduce') ? reducedMotion : false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  });

  const spy: MapSpyState = {
    mapProps: null,
    attributionProps: null,
    flyToCalls: [],
    easeToCalls: [],
    zoom: 14.5,
    bearing: 0,
  };

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    SVGElement: g.SVGElement,
    Node: g.Node,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    spy: g[SPY_KEY],
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g[SPY_KEY] = spy;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const h: DomHarness = {
    container,
    spy,
    setReducedMotion: (matches: boolean) => {
      reducedMotion = matches;
    },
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
    g.Element = prev.Element;
    g.SVGElement = prev.SVGElement;
    g.Node = prev.Node;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g[SPY_KEY] = prev.spy;
    dom.window.close();
  }
}

async function renderMap3DPage(mount: DomHarness['mount']) {
  const [
    { Map3DPage, CAPE_TOWN_VIEWPOINTS },
    { ProfileContext },
    { WorkspaceContext },
    { AuthContext },
    { MemoryRouter },
  ] = await Promise.all([
    import('../Map3DPage'),
    import('@/contexts/useProfile'),
    import('@/contexts/WorkspaceContext'),
    import('@/contexts/AuthContext'),
    import('react-router'),
  ]);

  const authValue = {
    user: null,
    claims: null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({} as never),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: 'guest',
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };

  const profileValue = {
    profile: null,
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

  await mount(
    React.createElement(
      MemoryRouter,
      { initialEntries: ['/app/map3d'] },
      React.createElement(
        AuthContext.Provider,
        { value: authValue },
        React.createElement(
          WorkspaceContext.Provider,
          { value: workspaceValue },
          React.createElement(
            ProfileContext.Provider,
            { value: profileValue },
            React.createElement(Map3DPage)
          )
        )
      )
    )
  );

  return { CAPE_TOWN_VIEWPOINTS };
}

describe('Map3DPage imperative MapRef camera transitions & attribution', () => {
  it('mounts uncontrolled Map with attributionControl={false} and compact AttributionControl', async () => {
    await withDom(async ({ mount, spy }) => {
      await renderMap3DPage(mount);

      assert.ok(spy.mapProps, 'Map component should mount when WebGL2 is available');
      assert.strictEqual(spy.mapProps.attributionControl, false);
      assert.strictEqual('pitch' in spy.mapProps, false, 'Map must not pass controlled pitch prop');
      assert.strictEqual('bearing' in spy.mapProps, false, 'Map must not pass controlled bearing prop');
      assert.ok(spy.attributionProps, 'Explicit AttributionControl should be mounted');
      assert.strictEqual(spy.attributionProps.compact, true);
      assert.strictEqual(spy.attributionProps.position, 'bottom-right');
    });
  });

  it('flies to each of the five curated hotspots with [lng, lat], zoom, pitch, and bearing', async () => {
    await withDom(async ({ container, mount, spy }) => {
      const { CAPE_TOWN_VIEWPOINTS } = await renderMap3DPage(mount);
      assert.strictEqual(CAPE_TOWN_VIEWPOINTS.length, 5);

      for (const vp of CAPE_TOWN_VIEWPOINTS) {
        const btn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes(vp.name)
        );
        assert.ok(btn, `Hotspot button for ${vp.name} should exist`);

        await act(async () => {
          btn.click();
        });

        const call = spy.flyToCalls[spy.flyToCalls.length - 1];
        assert.ok(call, `flyTo should be called for ${vp.name}`);
        assert.deepStrictEqual(call.center, [vp.lng, vp.lat]);
        assert.strictEqual(call.zoom, vp.zoom);
        assert.strictEqual(call.pitch, vp.tilt);
        assert.strictEqual(call.bearing, vp.heading);
        assert.ok(typeof call.duration === 'number' && call.duration > 0);
        assert.strictEqual(btn.getAttribute('aria-pressed'), 'true');
      }
    });
  });

  it('Zoom In and Zoom Out call easeTo with clamped zoom deltas without altering pitch', async () => {
    await withDom(async ({ container, mount, spy }) => {
      await renderMap3DPage(mount);

      const zoomInBtn = container.querySelector('button[aria-label="Zoom In"]') as HTMLButtonElement | null;
      const zoomOutBtn = container.querySelector('button[aria-label="Zoom Out"]') as HTMLButtonElement | null;
      assert.ok(zoomInBtn, 'Zoom In button should exist');
      assert.ok(zoomOutBtn, 'Zoom Out button should exist');

      await act(async () => {
        zoomInBtn.click();
      });
      const inCall = spy.easeToCalls[spy.easeToCalls.length - 1];
      assert.strictEqual(inCall.zoom, 15.5);
      assert.strictEqual('pitch' in inCall, false, 'Zoom In must not mutate camera pitch');

      await act(async () => {
        zoomOutBtn.click();
      });
      const outCall = spy.easeToCalls[spy.easeToCalls.length - 1];
      assert.strictEqual(outCall.zoom, 14.5);
      assert.strictEqual('pitch' in outCall, false, 'Zoom Out must not mutate camera pitch');

      // Verify clamping at upper and lower bounds [2, 20]
      spy.zoom = 19.8;
      await act(async () => {
        zoomInBtn.click();
      });
      assert.strictEqual(spy.easeToCalls[spy.easeToCalls.length - 1].zoom, 20);

      spy.zoom = 2.2;
      await act(async () => {
        zoomOutBtn.click();
      });
      assert.strictEqual(spy.easeToCalls[spy.easeToCalls.length - 1].zoom, 2);
    });
  });

  it('Rotate buttons call easeTo with 45-degree bearing steps without resetting center or zoom', async () => {
    await withDom(async ({ container, mount, spy }) => {
      await renderMap3DPage(mount);

      const ccwBtn = container.querySelector('button[aria-label="Rotate Counter-Clockwise"]') as HTMLButtonElement | null;
      const cwBtn = container.querySelector('button[aria-label="Rotate Clockwise"]') as HTMLButtonElement | null;
      assert.ok(ccwBtn, 'Rotate Counter-Clockwise button should exist');
      assert.ok(cwBtn, 'Rotate Clockwise button should exist');

      await act(async () => {
        cwBtn.click();
      });
      const cwCall = spy.easeToCalls[spy.easeToCalls.length - 1];
      assert.strictEqual(cwCall.bearing, 45);
      assert.strictEqual('center' in cwCall, false, 'Rotate must not reset map center');
      assert.strictEqual('zoom' in cwCall, false, 'Rotate must not reset map zoom');

      await act(async () => {
        ccwBtn.click();
      });
      const ccwCall = spy.easeToCalls[spy.easeToCalls.length - 1];
      assert.strictEqual(ccwCall.bearing, 0);
      assert.strictEqual('center' in ccwCall, false);
      assert.strictEqual('zoom' in ccwCall, false);
    });
  });

  it('passes duration: 0 to flyTo and easeTo when prefers-reduced-motion: reduce matches', async () => {
    await withDom(async ({ container, mount, spy, setReducedMotion }) => {
      setReducedMotion(true);
      await renderMap3DPage(mount);

      const tableMountainBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Table Mountain')
      );
      const zoomInBtn = container.querySelector('button[aria-label="Zoom In"]') as HTMLButtonElement | null;
      const cwBtn = container.querySelector('button[aria-label="Rotate Clockwise"]') as HTMLButtonElement | null;

      assert.ok(tableMountainBtn && zoomInBtn && cwBtn);

      await act(async () => {
        tableMountainBtn.click();
        zoomInBtn.click();
        cwBtn.click();
      });

      assert.strictEqual(spy.flyToCalls[0].duration, 0);
      assert.strictEqual(spy.easeToCalls[0].duration, 0);
      assert.strictEqual(spy.easeToCalls[1].duration, 0);
    });
  });

  it('buildUnifiedMap3DRedirectTarget forces view=3d, defaults base=hybrid, and preserves query params', async () => {
    const { buildUnifiedMap3DRedirectTarget } = await import('../Map3DPage');

    assert.strictEqual(
      buildUnifiedMap3DRedirectTarget(''),
      '/app/map?view=3d&base=hybrid'
    );
    assert.strictEqual(
      buildUnifiedMap3DRedirectTarget('?viewpoint=table-mountain&erf=12345'),
      '/app/map?viewpoint=table-mountain&erf=12345&view=3d&base=hybrid'
    );
    assert.strictEqual(
      buildUnifiedMap3DRedirectTarget('?base=satellite'),
      '/app/map?base=satellite&view=3d'
    );
  });

  it('UnifiedMapControlStack shows 3D Viewpoints picker only in 3D mode and flies to all 5 Cape Town landmarks', async () => {
    await withDom(async ({ container, mount }) => {
      const [{ UnifiedMapControlStack }, { CAPE_TOWN_VIEWPOINTS, findCapeTownViewpoint }] =
        await Promise.all([
          import('@/components/map/controls/UnifiedMapControlStack'),
          import('../map/capeTownViewpoints'),
        ]);

      assert.strictEqual(CAPE_TOWN_VIEWPOINTS.length, 5);
      for (const vp of CAPE_TOWN_VIEWPOINTS) {
        assert.strictEqual(findCapeTownViewpoint(vp.id)?.name, vp.name);
        assert.strictEqual(findCapeTownViewpoint(vp.name)?.id, vp.id);
      }

      const flyToCalls: Array<Record<string, unknown>> = [];
      const mockMapRef = {
        current: {
          flyTo: (opts: Record<string, unknown>) => flyToCalls.push(opts),
        },
      } as never;

      await mount(
        React.createElement(UnifiedMapControlStack, {
          mapRef: mockMapRef,
          onZoomIn: () => {},
          onZoomOut: () => {},
          is3D: false,
          onToggle3D: () => {},
          onResetNorth: () => {},
          currentBaseMap: 'hybrid',
          onSelectBaseMap: () => {},
          activeLayers: ['erf_boundaries'],
          setActiveLayers: () => {},
          currentViewport: { latitude: -33.9249, longitude: 18.4241, zoom: 14 },
        })
      );
      assert.strictEqual(
        container.querySelector('button[aria-label="3D Viewpoints"]'),
        null,
        '3D Viewpoints button must be hidden in 2D mode'
      );

      await mount(
        React.createElement(UnifiedMapControlStack, {
          mapRef: mockMapRef,
          onZoomIn: () => {},
          onZoomOut: () => {},
          is3D: true,
          onToggle3D: () => {},
          onResetNorth: () => {},
          currentBaseMap: 'hybrid',
          onSelectBaseMap: () => {},
          activeLayers: ['erf_boundaries'],
          setActiveLayers: () => {},
          currentViewport: { latitude: -33.9249, longitude: 18.4241, zoom: 14 },
        })
      );

      for (const vp of CAPE_TOWN_VIEWPOINTS) {
        const trigger = container.querySelector('button[aria-label="3D Viewpoints"]') as HTMLButtonElement | null;
        assert.ok(trigger, '3D Viewpoints button should render in 3D mode');

        await act(async () => {
          trigger.click();
        });

        const vpBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes(vp.name)
        );
        assert.ok(vpBtn, `Viewpoint button for ${vp.name} should render in popover`);

        await act(async () => {
          vpBtn.click();
        });

        const call = flyToCalls[flyToCalls.length - 1];
        assert.ok(call, `flyTo should be called for ${vp.name}`);
        assert.deepStrictEqual(call.center, [vp.lng, vp.lat]);
        assert.strictEqual(call.zoom, vp.zoom);
        assert.strictEqual(call.pitch, vp.tilt);
        assert.strictEqual(call.bearing, vp.heading);
      }
    });
  });
});
