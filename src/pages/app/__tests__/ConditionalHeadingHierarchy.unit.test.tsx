/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ConditionalHeadingHierarchy.unit.test.tsx
 * PURPOSE:
 *   Mounted DOM accessibility regression suite verifying that all 7
 *   conditional and fallback branches across Map3DPage, MapPage,
 *   ComparePage, TenantSettingsPage, and VerifyReportPage render a
 *   valid sequential native `h1`..`h6` heading outline with zero
 *   skipped heading levels (WCAG 2.2 SC 1.3.1 / G141 & SC 2.4.6).
 *
 * RESPONSIBILITIES:
 *   1. Map3DPage SuperAdmin barrier mode -> renders `h1`
 *   2. Map3DPage `!webglAvailable` fallback -> renders `h1` -> `h2` -> `h3`
 *   3. MapPage `!webglAvailable` fallback -> renders `h1` -> `h2` -> `h3`
 *   4. MapPage `mapsAuthError` InlineAlert -> renders `h1` -> `h2`
 *   5. ComparePage `hasBookmarks` banner -> renders `h1` -> `h2`
 *   6. TenantSettingsPage `security` tab -> renders `h1` -> `h2` -> `h3`
 *   7. VerifyReportPage `error` InlineAlert -> renders `h1` -> `h2`
 *
 * ARCHITECTURE ROLE:
 *   Runtime DOM counterpart to static checks in
 *   `scripts/qa/verify-heading-hierarchy.test.mjs`.
 *
 * DEPENDENCIES:
 *   - node:module, node:test, node:assert/strict, react, react-dom/client, jsdom
 *   - react-router (MemoryRouter, Route, Routes)
 *   - @/components/ui/__tests__/headingHierarchyTestHelper
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created mounted DOM heading hierarchy tests for all 7 conditional branches.
 *   - 2026-12-28: Updated Map3DPage redirect assertion to expect theme-respecting `/app/map?view=3d` (no forced `base=hybrid`).
 * ============================================================
 */

import { register } from 'node:module';
import { after, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { assertValidDomHeadingHierarchy } from '@/components/ui/__tests__/headingHierarchyTestHelper';

// Stub CSS module imports (e.g. maplibre-gl/dist/maplibre-gl.css) under Node ESM.
const CSS_STUB_LOADER =
  'data:text/javascript,' +
  encodeURIComponent(
    'export async function load(url, context, nextLoad) {' +
      '  if (url.endsWith(".css")) {' +
      '    return { format: "module", shortCircuit: true, source: "export default {};" };' +
      '  }' +
      '  return nextLoad(url, context);' +
      '}'
  );

register(CSS_STUB_LOADER);

interface DomHarness {
  dom: JSDOM;
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withFullDom(
  url: string,
  fn: (h: DomHarness) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url,
  });

  if (!dom.window.matchMedia) {
    (dom.window as unknown as Record<string, unknown>).matchMedia = () => ({
      matches: false,
      media: '',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    });
  }
  dom.window.scrollTo = () => {};
  const pendingRafTimers = new Set<ReturnType<typeof setTimeout>>();
  const stubRaf = (cb: FrameRequestCallback): number => {
    const id = setTimeout(() => {
      pendingRafTimers.delete(id);
      cb(Date.now());
    }, 0);
    pendingRafTimers.add(id);
    return Number(id);
  };
  const stubCaf = (id: number): void => {
    clearTimeout(id);
  };
  (dom.window as unknown as Record<string, unknown>).requestAnimationFrame = stubRaf;
  (dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = stubCaf;

  const g = globalThis as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'localStorage',
    'sessionStorage',
    'getComputedStyle',
    'HTMLElement',
    'Element',
    'Node',
    'NodeFilter',
    'Event',
    'EventTarget',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'FormData',
    'HTMLFormElement',
    'HTMLInputElement',
    'HTMLButtonElement',
    'MutationObserver',
    'ResizeObserver',
    'DOMRect',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const prev: Record<string, unknown> = {};
  for (const key of keys) {
    prev[key] = g[key];
  }
  const prevNavigator = globalThis.navigator;
  const prevFetch = globalThis.fetch;

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.sessionStorage = dom.window.sessionStorage;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.Event = dom.window.Event;
  g.EventTarget = dom.window.EventTarget;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.FormData = dom.window.FormData;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.MutationObserver = dom.window.MutationObserver;
  const ResizeObserverStub = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (dom.window as unknown as Record<string, unknown>).ResizeObserver = ResizeObserverStub;
  g.ResizeObserver = ResizeObserverStub;
  const DOMRectStub = class {
    x: number;
    y: number;
    width: number;
    height: number;
    top: number;
    right: number;
    bottom: number;
    left: number;
    constructor(x = 0, y = 0, width = 0, height = 0) {
      this.x = x;
      this.y = y;
      this.width = width;
      this.height = height;
      this.top = y;
      this.right = x + width;
      this.bottom = y + height;
      this.left = x;
    }
    toJSON() {
      return {
        x: this.x,
        y: this.y,
        width: this.width,
        height: this.height,
        top: this.top,
        right: this.right,
        bottom: this.bottom,
        left: this.left,
      };
    }
  };
  (dom.window as unknown as Record<string, unknown>).DOMRect = DOMRectStub;
  g.DOMRect = DOMRectStub;
  g.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window);
  g.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });

  globalThis.fetch = (async () =>
    ({
      ok: true,
      status: 200,
      json: async () => ({}),
      text: async () => '{}',
    }) as unknown as Response) as typeof fetch;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const h: DomHarness = {
    dom,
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
  } catch (err) {
    if (err instanceof AggregateError) {
      const details = err.errors
        .map((inner) => (inner instanceof Error ? inner.stack ?? inner.message : String(inner)))
        .join('\n--- inner error ---\n');
      throw new Error(`AggregateError:\n${details}`);
    }
    throw err;
  } finally {
    try {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
    } catch {
      // Ignore settled async flush errors during teardown
    }
    await h.unmount().catch(() => {});
    for (const timer of pendingRafTimers) {
      clearTimeout(timer);
    }
    pendingRafTimers.clear();
    for (const key of keys) {
      g[key] = prev[key];
    }
    Object.defineProperty(globalThis, 'navigator', {
      value: prevNavigator,
      configurable: true,
    });
    globalThis.fetch = prevFetch;
    dom.window.close();
  }
}

function makeWorkspaceValue() {
  return {
    activeProject: null,
    setActiveProjectId: () => {},
    isLoading: false,
    exportProjectGeoJSON: () => {},
    activeTenantId: 'tenant-1',
    setActiveTenantId: () => {},
    updateProject: async () => {},
  };
}

function makeGuestAuthValue() {
  return {
    user: null,
    claims: null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({}) as never,
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

function makeAuthValue(role: 'super_admin' | 'tenant_admin' | 'standard_user' = 'tenant_admin') {
  return {
    user: {
      uid: 'user-1',
      email: 'analyst@capewise.co.za',
      displayName: 'CapeWise Analyst',
      getIdToken: async () => 'mock-session-jwt',
    } as never,
    claims: { role, tenantId: 'tenant-1' },
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({}) as never,
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => role === 'super_admin',
    hasPermission: () => true,
    role,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

function makeProfileValue(overrides: {
  role?: 'super_admin' | 'tenant_admin' | 'standard_user';
  isSuperAdmin?: boolean;
  isTenantAdmin?: boolean;
  browseMode?: 'admin' | 'general';
} = {}) {
  const role = overrides.role ?? 'tenant_admin';
  const isSuperAdmin = overrides.isSuperAdmin ?? role === 'super_admin';
  const isTenantAdmin = overrides.isTenantAdmin ?? role === 'tenant_admin';
  return {
    profile: {
      uid: 'user-1',
      fullName: 'CapeWise Analyst',
      role,
      tenantId: 'tenant-1',
      defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
      defaultZoom: 14,
      defaultBasemap: 'streets' as const,
      theme: 'light' as const,
    },
    loading: false,
    error: null,
    updateProfile: async () => {},
    isAdmin: isSuperAdmin || isTenantAdmin,
    isSuperAdmin,
    isTenantAdmin,
    browseMode: overrides.browseMode ?? (isSuperAdmin ? 'admin' : 'general'),
    toggleBrowseMode: () => {},
    setBrowseMode: () => {},
  };
}

describe('Conditional and fallback DOM heading hierarchy (all 7 branches)', () => {
  after(async () => {
    try {
      const { terminate } = await import('firebase/firestore');
      const { db } = await import('@/lib/firebase');
      await terminate(db);
    } catch {
      // Firestore client may already be terminated or uninitialized.
    }
  });
  it('1. Map3DPage SuperAdmin barrier renders an h1 with zero skipped levels', async () => {
    await withFullDom('http://localhost/app/map-3d', async ({ container, mount }) => {
      const { MemoryRouter } = await import('react-router');
      const { ProfileContext } = await import('@/contexts/useProfile');
      const { WorkspaceContext } = await import('@/contexts/WorkspaceContext');
      const { ThemeProvider } = await import('@/contexts/ThemeContext');
      const { MotionPreferenceProvider } = await import('@/contexts/MotionPreferenceContext');
      const { Map3DPage } = await import('../Map3DPage');

      await mount(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/map-3d'] },
          React.createElement(
            MotionPreferenceProvider,
            null,
            React.createElement(
              ThemeProvider,
              null,
              React.createElement(
                ProfileContext.Provider,
                { value: makeProfileValue({ role: 'super_admin', isSuperAdmin: true, browseMode: 'admin' }) },
                React.createElement(
                  WorkspaceContext.Provider,
                  { value: makeWorkspaceValue() },
                  React.createElement(Map3DPage)
                )
              )
            )
          )
        )
      );

      assert.ok(container.querySelector('#superadmin-map3d-restriction'));
      const headings = assertValidDomHeadingHierarchy(container, 'Map3DPage (SuperAdmin barrier)');
      assert.equal(headings[0]?.tagName, 'h1');
      assert.match(headings[0]?.text ?? '', /SuperAdmin 3D Map Barrier Mode/);
    });
  });

  it('2. Map3DPage non-SuperAdmin redirects cleanly to unified /app/map?view=3d', async () => {
    await withFullDom('http://localhost/app/map3d', async ({ container, mount }) => {
      const { MemoryRouter, Routes, Route, useLocation } = await import('react-router');
      const { AuthContext } = await import('@/contexts/AuthContext');
      const { ProfileContext } = await import('@/contexts/useProfile');
      const { WorkspaceContext } = await import('@/contexts/WorkspaceContext');
      const { ThemeProvider } = await import('@/contexts/ThemeContext');
      const { MotionPreferenceProvider } = await import('@/contexts/MotionPreferenceContext');
      const { Map3DPage } = await import('../Map3DPage');

      const RedirectProbe: React.FC = () => {
        const loc = useLocation();
        return React.createElement('h1', null, `${loc.pathname}${loc.search}`);
      };

      await mount(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/map3d'] },
          React.createElement(
            AuthContext.Provider,
            { value: makeGuestAuthValue() },
            React.createElement(
              MotionPreferenceProvider,
              null,
              React.createElement(
                ThemeProvider,
                null,
                React.createElement(
                  ProfileContext.Provider,
                  { value: makeProfileValue({ role: 'standard_user', isSuperAdmin: false, browseMode: 'general' }) },
                  React.createElement(
                    WorkspaceContext.Provider,
                    { value: makeWorkspaceValue() },
                    React.createElement(
                      Routes,
                      null,
                      React.createElement(Route, { path: '/app/map3d', element: React.createElement(Map3DPage) }),
                      React.createElement(Route, { path: '/app/map', element: React.createElement(RedirectProbe) })
                    )
                  )
                )
              )
            )
          )
        )
      );

      const headings = assertValidDomHeadingHierarchy(container, 'Map3DPage (redirect to /app/map?view=3d)');
      assert.strictEqual(headings[0]?.tagName, 'h1');
      assert.strictEqual(headings[0]?.text, '/app/map?view=3d');
    });
  });

  it('3 & 4. MapPage !webglAvailable fallback and mapsAuthError alert render valid sequential outlines', async () => {
    await withFullDom('http://localhost/app/map', async ({ dom, container, mount, unmount }) => {
      const { MemoryRouter, Route, Routes } = await import('react-router');
      const { AuthContext } = await import('@/contexts/AuthContext');
      const { ProfileContext } = await import('@/contexts/useProfile');
      const { WorkspaceContext } = await import('@/contexts/WorkspaceContext');
      const { ImpersonationProvider } = await import('@/contexts/ImpersonationContext');
      const { ThemeProvider } = await import('@/contexts/ThemeContext');
      const { ConnectionHealthProvider } = await import('@/contexts/ConnectionHealthContext');
      const { CompareProvider } = await import('@/contexts/CompareContext');
      const { EnvironmentalProvider } = await import('@/contexts/EnvironmentalContext');
      const { DestructiveActionProvider } = await import('@/contexts/DestructiveActionContext');
      const { MotionPreferenceProvider } = await import('@/contexts/MotionPreferenceContext');
      const { OverlayRegistryProvider } = await import('@/contexts/OverlayRegistryContext');
      const { MapPage } = await import('../MapPage');

      await mount(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/map'] },
          React.createElement(
            AuthContext.Provider,
            { value: makeGuestAuthValue() },
            React.createElement(
              ProfileContext.Provider,
              {
                value: {
                  ...makeProfileValue({ role: 'standard_user', isSuperAdmin: false, browseMode: 'general' }),
                  profile: null,
                },
              },
              React.createElement(
                ImpersonationProvider,
                null,
                React.createElement(
                  WorkspaceContext.Provider,
                  { value: makeWorkspaceValue() },
                  React.createElement(
                    MotionPreferenceProvider,
                    null,
                    React.createElement(
                      ThemeProvider,
                      null,
                      React.createElement(
                        ConnectionHealthProvider,
                        null,
                        React.createElement(
                          CompareProvider,
                          { autoHydrate: false },
                          React.createElement(
                            EnvironmentalProvider,
                            null,
                            React.createElement(
                              DestructiveActionProvider,
                              null,
                              React.createElement(
                                OverlayRegistryProvider,
                                null,
                                React.createElement(
                                  Routes,
                                  null,
                                  React.createElement(Route, {
                                    path: '/app/map',
                                    element: React.createElement(MapPage),
                                  })
                                )
                              )
                            )
                          )
                        )
                      )
                    )
                  )
                )
              )
            )
          )
        )
      );

      // Branch 3: !webglAvailable fallback in JSDOM
      const webglHeadings = assertValidDomHeadingHierarchy(container, 'MapPage (!webglAvailable)');
      assert.ok(
        webglHeadings.some(
          (h) => h.tagName === 'h2' && h.text.includes('WebGL Graphics Acceleration Required')
        ),
        'MapPage WebGL fallback heading must render as h2'
      );
      assert.ok(
        webglHeadings.some((h) => h.tagName === 'h3' && h.text.includes('Recommended Steps')),
        'MapPage Recommended Steps must render as h3'
      );

      // Branch 4: trigger mapsAuthError via google-maps-auth-failure event
      await act(async () => {
        dom.window.dispatchEvent(new dom.window.Event('google-maps-auth-failure'));
      });

      const authErrHeadings = assertValidDomHeadingHierarchy(container, 'MapPage (mapsAuthError)');
      assert.ok(
        authErrHeadings.some(
          (h) => h.tagName === 'h2' && h.text.includes('Google Maps Authorization Issue')
        ),
        'MapPage mapsAuthError InlineAlert title must render as h2'
      );

      // Unmount and terminate any background Firestore listeners while JSDOM window is still active
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      await unmount();
      try {
        const { terminate } = await import('firebase/firestore');
        const { db } = await import('@/lib/firebase');
        await terminate(db);
      } catch {
        // Ignore if already terminated
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  });

  it('5. ComparePage hasBookmarks banner renders h2 under h1 with zero skipped levels', async () => {
    await withFullDom('http://localhost/app/compare', async ({ container, mount }) => {
      const { MemoryRouter, Route, Routes } = await import('react-router');
      const { AuthContext } = await import('@/contexts/AuthContext');
      const { ConnectionHealthProvider } = await import('@/contexts/ConnectionHealthContext');
      const { CompareProvider, persistCompareItems } = await import('@/contexts/CompareContext');
      const { ComparePage } = await import('../ComparePage');

      persistCompareItems([
        {
          id: 'bm-1',
          type: 'bookmark',
          title: 'Sea Point Bookmark',
          subtitle: 'Sea Point',
          projectId: null,
        },
      ]);

      await mount(
        React.createElement(
          AuthContext.Provider,
          { value: makeGuestAuthValue() },
          React.createElement(
            ConnectionHealthProvider,
            null,
            React.createElement(
              CompareProvider,
              { autoHydrate: false },
              React.createElement(
                MemoryRouter,
                { initialEntries: ['/app/compare'] },
                React.createElement(
                  Routes,
                  null,
                  React.createElement(Route, {
                    path: '/app/compare',
                    element: React.createElement(ComparePage),
                  })
                )
              )
            )
          )
        )
      );

      const headings = assertValidDomHeadingHierarchy(container, 'ComparePage (hasBookmarks)');
      assert.ok(
        headings.some((h) => h.tagName === 'h2' && h.text.includes('Authoritative Data Linkage')),
        'ComparePage hasBookmarks banner heading must render as h2'
      );
    });
  });

  it('6. TenantSettingsPage security tab renders sequential h1 -> h2 -> h3', async () => {
    await withFullDom('http://localhost/app/settings?tab=security', async ({ container, mount }) => {
      const { MemoryRouter, Route, Routes } = await import('react-router');
      const { AuthContext } = await import('@/contexts/AuthContext');
      const { ProfileContext } = await import('@/contexts/useProfile');
      const { TenantSettingsPage } = await import('../TenantSettingsPage');

      const tenant = {
        id: 'tenant-1',
        name: 'Cape Town Advisory',
        plan: 'pro' as const,
        maxUsers: 25,
        currentUsers: 4,
        settings: {
          defaultMunicipality: 'City of Cape Town',
          allowPublicShareLinks: true,
          requireMfa: false,
          enableAuditLogs: true,
          sessionTimeoutMinutes: 60,
          brandColor: 'blue',
          whiteLabeling: false,
        },
        createdAt: new Date('2026-01-01T00:00:00Z'),
        updatedAt: new Date('2026-01-01T00:00:00Z'),
        ownerId: 'user-1',
        status: 'active' as const,
      };

      await mount(
        React.createElement(
          AuthContext.Provider,
          { value: makeAuthValue('tenant_admin') },
          React.createElement(
            ProfileContext.Provider,
            { value: makeProfileValue({ role: 'tenant_admin', isTenantAdmin: true }) },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/settings?tab=security'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/settings',
                  element: React.createElement(TenantSettingsPage, {
                    loadTenant: async () => tenant,
                    saveTenant: async () => {},
                    getIdToken: async () => 'mock-session-jwt',
                  }),
                })
              )
            )
          )
        )
      );

      const headings = assertValidDomHeadingHierarchy(container, 'TenantSettingsPage (security tab)');
      assert.ok(
        headings.some((h) => h.tagName === 'h2' && h.text.includes('Organization Security Mandates')),
        'Security tab heading must render as h2'
      );
      assert.ok(
        headings.some((h) => h.tagName === 'h3' && h.text.includes('Workspace Data Isolation')),
        'Workspace Data Isolation card heading must render as h3'
      );
    });
  });

  it('7. VerifyReportPage error branch renders InlineAlert heading as h2 under h1', async () => {
    await withFullDom('http://localhost/verify/INVALID-SEAL', async ({ container, mount }) => {
      globalThis.fetch = (async () =>
        ({
          ok: false,
          status: 404,
          json: async () => ({
            status: 'unregistered',
            error: 'No sealed report was found for this identifier.',
          }),
        }) as unknown as Response) as typeof fetch;

      const { MemoryRouter, Route, Routes } = await import('react-router');
      const { VerifyReportPage } = await import('../../VerifyReportPage');

      await mount(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/verify/INVALID-SEAL'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/verify/:sealId',
              element: React.createElement(VerifyReportPage),
            })
          )
        )
      );

      const headings = assertValidDomHeadingHierarchy(container, 'VerifyReportPage (error branch)');
      assert.ok(
        headings.some((h) => h.tagName === 'h2' && h.text.includes('Seal Not Registered')),
        'VerifyReportPage error InlineAlert heading must render as h2'
      );
    });
  });
});
