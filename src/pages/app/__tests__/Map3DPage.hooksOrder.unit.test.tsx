/**
 * ============================================================
 * FILE: src/pages/app/__tests__/Map3DPage.hooksOrder.unit.test.tsx
 * PURPOSE:
 *   Regression gate for React hook-order crashes ("Rendered more hooks than
 *   during the previous render") in Map3DPage. Map3DPage previously declared
 *   `camera` and `mapMode` useState hooks after the SuperAdmin barrier early
 *   return, crashing when a SuperAdmin clicked "Switch to General Browse Mode".
 *
 * RESPONSIBILITIES:
 *   - Register a lightweight Node ESM loader hook to stub `.css` imports so
 *     Map3DPage (which imports maplibre-gl/dist/maplibre-gl.css) can be loaded
 *     directly under tsx + node:test.
 *   - Render Map3DPage in SuperAdmin barrier mode (isSuperAdmin=true,
 *     browseMode='admin').
 *   - Click "Switch to General Browse Mode" to update browseMode to 'general'.
 *   - Assert Map3DPage transitions cleanly to the 3D explorer view without
 *     throwing a React hooks-order error.
 *
 * ARCHITECTURE ROLE:
 *   Unit regression test registered in package.json under `test:unit`
 *   (executed by `npm run test:all` and `npm run gates`).
 *
 * KEY ELEMENTS:
 *   - registerHooks: synchronous Node ESM load hook stubbing `.css` imports
 *   - withDom: jsdom + createRoot + act test harness
 *   - Stateful TestProviders wrapping WorkspaceContext and ProfileContext
 *
 * DEPENDENCIES:
 *   - node:module, node:test, node:assert/strict, react, react-dom/client, jsdom
 *   - ../Map3DPage, @/contexts/ProfileContext (useProfile), @/contexts/WorkspaceContext
 * ============================================================
 */

import { registerHooks } from 'node:module';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act, useState } from 'react';
import { JSDOM } from 'jsdom';

// Stub CSS module imports (maplibre-gl/dist/maplibre-gl.css) under Node ESM.
registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith('.css')) {
      return { format: 'module', shortCircuit: true, source: 'export default {};' };
    }
    return nextLoad(url, context);
  },
});

const HOOKS_ERROR = /more hooks|hook order|#310/i;

interface DomHarness {
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map-3d',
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

describe('Map3DPage hook order (SuperAdmin barrier -> General Browse Mode)', () => {
  it('switches from SuperAdmin barrier mode to General Browse Mode without throwing a hooks error', async () => {
    const [{ Map3DPage }, { ProfileContext }, { WorkspaceContext }, { AuthContext }, { MemoryRouter, Routes, Route, useLocation }] =
      await Promise.all([
        import('../Map3DPage'),
        import('@/contexts/useProfile'),
        import('@/contexts/WorkspaceContext'),
        import('@/contexts/AuthContext'),
        import('react-router'),
      ]);

    const UnifiedMapProbe: React.FC = () => {
      const loc = useLocation();
      return React.createElement(
        'div',
        { 'data-testid': 'unified-map-probe' },
        `${loc.pathname}${loc.search}`
      );
    };

    const Harness: React.FC = () => {
      const [browseMode, setBrowseMode] = useState<'admin' | 'general'>('admin');

      const authValue = {
        user: { uid: 'super-admin-1', email: 'admin@capewise.co.za' } as never,
        claims: { role: 'super_admin' },
        loading: false,
        isAuthReady: true,
        googleAccessToken: null,
        signInWithGoogle: async () => ({} as never),
        signUpWithEmail: async () => {},
        signInWithEmail: async () => {},
        logout: async () => {},
        isSuperAdmin: () => true,
        hasPermission: () => true,
        role: 'super_admin',
        refreshCustomClaims: async () => {},
        logPermissionDeniedError: () => {},
      };

      const profileValue = {
        profile: {
          uid: 'super-admin-1',
          fullName: 'Super Admin',
          role: 'super_admin',
          defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
          defaultZoom: 14,
          defaultBasemap: 'hybrid',
          theme: 'dark-intelligence',
        },
        loading: false,
        error: null,
        updateProfile: async () => {},
        isAdmin: true,
        isSuperAdmin: true,
        isTenantAdmin: false,
        browseMode,
        toggleBrowseMode: () =>
          setBrowseMode((prev) => (prev === 'admin' ? 'general' : 'admin')),
        setBrowseMode,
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

      const AdminDashboardProbe: React.FC = () =>
        React.createElement('div', { 'data-testid': 'admin-dashboard-probe' }, 'Admin Dashboard');

      return React.createElement(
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
              React.createElement(
                Routes,
                null,
                React.createElement(Route, { path: '/app/map3d', element: React.createElement(Map3DPage) }),
                React.createElement(Route, { path: '/app/map', element: React.createElement(UnifiedMapProbe) }),
                React.createElement(Route, { path: '/app/admin-dashboard', element: React.createElement(AdminDashboardProbe) })
              )
            )
          )
        )
      );
    };

    await withDom(async ({ container, mount }) => {
      let thrown: unknown = null;
      try {
        await mount(React.createElement(Harness));

        // Initial state: SuperAdmin barrier screen is rendered
        const barrier = container.querySelector('#superadmin-map3d-restriction');
        assert.ok(barrier, 'SuperAdmin barrier screen should render initially');

        // Barrier must not link to /app/map (which would loop into MapPage's barrier screen)
        const map2dLink = container.querySelector('a[href="/app/map"]');
        assert.strictEqual(map2dLink, null, 'SuperAdmin barrier must not link to /app/map');

        const adminDashboardLink = container.querySelector('a[href="/app/admin-dashboard"]');
        assert.ok(adminDashboardLink, 'SuperAdmin barrier must link directly to /app/admin-dashboard');
        assert.ok(
          adminDashboardLink.textContent?.includes('SuperAdmin Dashboard'),
          'Admin dashboard link must be labeled for the SuperAdmin Dashboard'
        );

        const switchBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Switch to General Browse Mode')
        );
        assert.ok(switchBtn, 'Switch to General Browse Mode button should exist');

        // Transition: click switch button to set browseMode -> 'general'
        await act(async () => {
          switchBtn.click();
        });

        assert.strictEqual(
          container.querySelector('#superadmin-map3d-restriction'),
          null,
          'SuperAdmin barrier should unmount after switching to general mode'
        );
        const probe = container.querySelector('[data-testid="unified-map-probe"]');
        assert.ok(probe, 'Map3DPage should redirect to unified /app/map route after switching to general mode');
        assert.strictEqual(
          probe.textContent,
          '/app/map?view=3d&base=hybrid',
          'Redirect target must enable 3D satellite hybrid mode on /app/map'
        );
      } catch (err) {
        thrown = err;
      }

      assert.ok(
        !(thrown instanceof Error && HOOKS_ERROR.test(thrown.message)),
        `hooks-order regression: ${thrown instanceof Error ? thrown.message : thrown}`
      );
      assert.strictEqual(
        thrown,
        null,
        `unexpected error: ${thrown instanceof Error ? thrown.message : thrown}`
      );
    });

    // Clicking the SuperAdmin Dashboard link navigates cleanly to /app/admin-dashboard
    await withDom(async ({ container, mount }) => {
      await mount(React.createElement(Harness));
      const adminDashboardLink = container.querySelector('a[href="/app/admin-dashboard"]') as HTMLAnchorElement | null;
      assert.ok(adminDashboardLink, 'expected /app/admin-dashboard link on barrier screen');

      await act(async () => {
        adminDashboardLink.click();
      });

      const dashboardProbe = container.querySelector('[data-testid="admin-dashboard-probe"]');
      assert.ok(dashboardProbe, 'clicking SuperAdmin Dashboard link must navigate to /app/admin-dashboard');
    });
  });
});
