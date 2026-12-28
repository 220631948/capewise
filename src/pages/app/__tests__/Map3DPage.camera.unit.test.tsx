/**
 * ============================================================
 * FILE: src/pages/app/__tests__/Map3DPage.camera.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying the consolidated 3D Explorer workflow:
 *   - Map3DPage redirects public/standard visitors to /app/map?view=3d&base=hybrid
 *     while preserving incoming ?erf= and ?viewpoint= parameters
 *   - UnifiedMapControlStack exposes the compact 3D Viewpoints preset picker
 *     only when is3D is active, and flies the MapLibre camera to all 5
 *     CAPE_TOWN_VIEWPOINTS landmarks with [lng, lat], zoom, pitch, and bearing
 *   - findCapeTownViewpoint resolves all 5 landmarks by slug and display name
 *
 * RESPONSIBILITIES:
 *   - Test buildUnifiedMap3DRedirectTarget and Map3DPage redirect rendering
 *   - Test UnifiedMapControlStack 3D viewpoint selector visibility and flyTo calls
 *   - Test CAPE_TOWN_VIEWPOINTS and findCapeTownViewpoint pure helpers
 *
 * ARCHITECTURE ROLE:
 *   Node test runner unit suite registered in package.json under `test:unit`.
 *
 * KEY ELEMENTS:
 *   - withDom: jsdom + createRoot + act harness
 *   - UnifiedMapControlStack + mock MapRef flyTo spy
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/client, react-router, jsdom
 *   - ../Map3DPage, ../map/capeTownViewpoints, @/components/map/controls/UnifiedMapControlStack
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { registerFirebaseTeardown, TestProviders, withJsdom } from '@/test';
import { WorkspaceContext } from '@/contexts/WorkspaceContext';

registerFirebaseTeardown();

interface DomHarness {
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
  spy: MapSpyState;
  setReducedMotion: (matches: boolean) => void;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  let reducedMotion = false;
  const spy: MapSpyState = {
    mapProps: null,
    attributionProps: null,
    flyToCalls: [],
    easeToCalls: [],
    zoom: 14.5,
    bearing: 0,
  };

  await withJsdom(
    {
      url: 'http://localhost/app/map3d',
      setupWindow: (win) => {
        Object.defineProperty(win, 'WebGL2RenderingContext', {
          configurable: true,
          value: function WebGL2RenderingContext() {},
        });
        Object.defineProperty(win.HTMLCanvasElement.prototype, 'getContext', {
          configurable: true,
          value: (type: string) => (type === 'webgl2' ? {} : null),
        });
        Object.defineProperty(win, 'matchMedia', {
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
      },
      extraGlobals: {
        [SPY_KEY]: spy,
      },
    },
    async ({ container, mount, unmount }) => {
      await fn({
        container,
        spy,
        setReducedMotion: (matches: boolean) => {
          reducedMotion = matches;
        },
        mount,
        unmount,
      });
    },
  );
}

interface MapSpyState {
  mapProps: Record<string, unknown> | null;
  attributionProps: Record<string, unknown> | null;
  flyToCalls: Array<Record<string, unknown>>;
  easeToCalls: Array<Record<string, unknown>>;
  zoom: number;
  bearing: number;
}

const SPY_KEY = '__MAP3D_CAMERA_TEST_SPY__';

const workspaceValue = {
  activeProject: null,
  setActiveProjectId: async () => {},
  isLoading: false,
  exportProjectGeoJSON: () => {},
  activeTenantId: null,
  setActiveTenantId: () => {},
  updateProject: async () => {},
} as any;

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

describe('Consolidated 3D Explorer launcher and UnifiedMapControlStack 3D viewpoints', () => {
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

  it('Map3DPage redirects public visitors into unified /app/map?view=3d&base=hybrid', async () => {
    await withDom(async ({ container, mount }) => {
      const [{ Map3DPage }, { ProfileContext }, { MemoryRouter, Routes, Route, useLocation }] =
        await Promise.all([
          import('../Map3DPage'),
          import('@/contexts/useProfile'),
          import('react-router'),
        ]);

      const MapProbe: React.FC = () => {
        const loc = useLocation();
        return React.createElement('div', { 'data-testid': 'map-probe' }, `${loc.pathname}${loc.search}`);
      };

      await mount(
        React.createElement(
          TestProviders,
          { router: { initialEntries: ['/app/map3d'] }, auth: true },
          React.createElement(
            WorkspaceContext.Provider,
            { value: workspaceValue },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/map3d?viewpoint=cape-town-cbd'] },
              React.createElement(
                ProfileContext.Provider,
                { value: profileValue },
                React.createElement(
                  Routes,
                  null,
                  React.createElement(Route, { path: '/app/map3d', element: React.createElement(Map3DPage) }),
                  React.createElement(Route, { path: '/app/map', element: React.createElement(MapProbe) })
                )
              )
            )
          )
        )
      );

      const probe = container.querySelector('[data-testid="map-probe"]');
      assert.ok(probe, 'Public visitor should be redirected to /app/map');
      assert.strictEqual(
        probe.textContent,
        '/app/map?viewpoint=cape-town-cbd&view=3d&base=hybrid'
      );
    });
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

      // 1. In 2D mode, 3D Viewpoints trigger must NOT render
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

      // 2. In 3D mode, clicking 3D Viewpoints opens all 5 landmarks and invokes flyTo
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
