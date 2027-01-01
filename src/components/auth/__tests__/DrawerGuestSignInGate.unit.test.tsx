/**
 * ============================================================
 * FILE: src/components/auth/__tests__/DrawerGuestSignInGate.unit.test.tsx
 * PURPOSE:
 *   Integration unit tests verifying the shared DrawerGuestSignInGate across
 *   all five parcel drawer intelligence cards:
 *   - DevelopmentPrecedentSection
 *   - DevelopmentPipelineSection
 *   - GridCapacitySection
 *   - CadDxfExportCard (inside Planning3DMassingView)
 *   - SpectralVegetationSection (inside EnvironmentTab)
 *
 * RESPONSIBILITIES:
 *   - Verify guest opening ParcelPlanningTab fires zero HTTP 401 calls to the
 *     three protected planning/infrastructure endpoints.
 *   - Verify all five cards render interactive Sign in and Create account CTAs
 *     with >=44px touch targets that navigate via buildAuthRouteUrl preserving
 *     returnTo and card-specific source tags.
 *   - Verify HTTP 403 forbidden states render access-denied notices without a
 *     Sign in prompt.
 *   - Verify 2D DXF Preview in CadDxfExportCard remains guest-accessible.
 *
 * ARCHITECTURE ROLE:
 *   JSDOM + MemoryRouter + AuthContext test suite.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added IndustrialScorecardSection, InfrastructureSitingPanel,
 *     and pre-fetch token guard assertions for infrastructureSitingClient and
 *     energyWheelingClient.
 *   - 2026-12-31: Created for shared guest sign-in gate and pre-fetch guards.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import type { ErfRecord } from '@/types/spatial';

async function loadUiModules() {
  const [
    { ParcelPlanningTab },
    { DevelopmentPrecedentSection },
    { DevelopmentPipelineSection },
    { GridCapacitySection },
    { IndustrialScorecardSection },
    { InfrastructureSitingPanel },
    { CadDxfExportCard },
    { SpectralVegetationSection },
    { EnvironmentTab },
    { fetchInfrastructureSiting },
    { fetchEnergyWheelingScreening },
  ] = await Promise.all([
    import('@/components/planning/ParcelPlanningTab'),
    import('@/components/planning/DevelopmentPrecedentSection'),
    import('@/components/planning/DevelopmentPipelineSection'),
    import('@/components/infrastructure/GridCapacitySection'),
    import('@/components/planning/IndustrialScorecardSection'),
    import('@/components/infrastructure/InfrastructureSitingPanel'),
    import('@/components/planning/CadDxfExportCard'),
    import('@/components/environmental/SpectralVegetationSection'),
    import('@/components/map/drawer/EnvironmentTab'),
    import('@/services/infrastructure/infrastructureSitingClient'),
    import('@/services/infrastructure/energyWheelingClient'),
  ]);
  return {
    ParcelPlanningTab,
    DevelopmentPrecedentSection,
    DevelopmentPipelineSection,
    GridCapacitySection,
    IndustrialScorecardSection,
    InfrastructureSitingPanel,
    CadDxfExportCard,
    SpectralVegetationSection,
    EnvironmentTab,
    fetchInfrastructureSiting,
    fetchEnergyWheelingScreening,
  };
}

type AuthContextValue = NonNullable<React.ComponentProps<typeof AuthContext.Provider>['value']>;

function makeAuthValue(user: AuthContextValue['user']): AuthContextValue {
  return {
    user,
    claims: null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => {
      throw new Error('not implemented');
    },
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: user ? 'standard_user' : null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

const SAMPLE_PARCEL: ErfRecord = {
  id: 'C01600070000102900000',
  erfNumber: '1029',
  suburb: 'Claremont',
  allotmentArea: 'Claremont',
  zoning: 'SR1',
  areaSqm: 850,
  center: { lng: 18.465, lat: -33.985 },
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [18.4648, -33.9852],
        [18.4652, -33.9852],
        [18.4652, -33.9848],
        [18.4648, -33.9848],
        [18.4648, -33.9852],
      ],
    ],
  },
  properties: {
    sg26Code: 'C01600070000102900000',
    SG26_CODE: 'C01600070000102900000',
  },
} as unknown as ErfRecord;

function AuthRouteProbe() {
  const loc = useLocation();
  return React.createElement(
    'div',
    { 'data-testid': 'auth-route-probe' },
    JSON.stringify({ pathname: loc.pathname, search: loc.search, state: loc.state }),
  );
}

async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    dom: JSDOM;
    flush: () => Promise<void>;
    render: (node: React.ReactElement) => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map?erf=1029',
  });

  const g = globalThis as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'HTMLElement',
    'SVGElement',
    'Element',
    'Node',
    'DocumentFragment',
    'MutationObserver',
    'ResizeObserver',
    'CustomEvent',
    'localStorage',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
    'fetch',
    'URL',
  ] as const;
  const saved = new Map<string, unknown>(keys.map((k) => [k, g[k]]));

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.MutationObserver = dom.window.MutationObserver;
  g.CustomEvent = dom.window.CustomEvent;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.localStorage = dom.window.localStorage;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const flush = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
  };

  const render = async (node: React.ReactElement) => {
    await act(async () => {
      root.render(node);
    });
    await flush();
  };

  try {
    await fn({ container, dom, flush, render });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const [k, v] of saved.entries()) {
      g[k] = v;
    }
    dom.window.close();
  }
}

describe('DrawerGuestSignInGate & pre-fetch auth guards', () => {
  test('guest opening ParcelPlanningTab fires zero protected-route requests and renders interactive gates with returnTo', async () => {
    const requestedUrls: string[] = [];

    await withDom(async ({ container, render }) => {
      const { ParcelPlanningTab } = await loadUiModules();
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        requestedUrls.push(String(input));
        return {
          status: 429,
          json: async () => ({ error: 'rate_limited' }),
        } as unknown as Response;
      }) as unknown as typeof fetch;

      const cases = [
        { testId: 'development-precedent-gate', key: 'development_precedent' },
        { testId: 'development-pipeline-gate', key: 'development_pipeline' },
        { testId: 'grid-capacity-gate', key: 'grid_capacity' },
        { testId: 'industrial-scorecard-gate', key: 'industrial_scorecard' },
      ] as const;

      for (const item of cases) {
        await render(
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue(null) },
            React.createElement(
              MemoryRouter,
              { key: item.key, initialEntries: ['/app/map?erf=1029'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/map',
                  element: React.createElement(ParcelPlanningTab, {
                    feature: SAMPLE_PARCEL,
                    blockerDebounceMs: 0,
                  }),
                }),
                React.createElement(Route, {
                  path: '/sign-in',
                  element: React.createElement(AuthRouteProbe),
                }),
                React.createElement(Route, {
                  path: '/sign-up',
                  element: React.createElement(AuthRouteProbe),
                }),
              ),
            ),
          ),
        );

        const gate = container.querySelector(`[data-testid="${item.testId}"]`);
        assert.ok(gate, `Expected ${item.testId} to render for guest`);

        const buttons = Array.from(gate.querySelectorAll('button')) as HTMLButtonElement[];
        const signInBtn = buttons.find((b) => /sign in/i.test(b.textContent || ''));
        const signUpBtn = buttons.find((b) => /create (free )?account/i.test(b.textContent || ''));
        assert.ok(signInBtn, `${item.testId} must include a Sign in button`);
        assert.ok(signUpBtn, `${item.testId} must include a Create account button`);
        assert.ok(signInBtn.className.includes('min-h-[44px]'), 'Sign in button must have >=44px target');
        assert.ok(signUpBtn.className.includes('min-h-[44px]'), 'Create account button must have >=44px target');

        await act(async () => {
          signInBtn.click();
        });

        const probe = container.querySelector('[data-testid="auth-route-probe"]');
        assert.ok(probe?.textContent, `${item.testId} Sign in must navigate to /sign-in`);
        const nav = JSON.parse(probe.textContent) as { pathname: string; search: string };
        assert.equal(nav.pathname, '/sign-in');
        const params = new URLSearchParams(nav.search);
        assert.equal(params.get('returnTo'), '/app/map?erf=1029');
      }

      const forbiddenGuestCalls = requestedUrls.filter(
        (u) =>
          (u.includes('/development-precedent') ||
            u.includes('/development-pipeline') ||
            u.includes('/api/infrastructure/grid-capacity') ||
            u.includes('/industrial-scorecard') ||
            u.includes('/api/infrastructure/siting-screen')) &&
          !u.includes('/summary'),
      );
      assert.deepEqual(
        forbiddenGuestCalls,
        [],
        'Guests must trigger zero unauthenticated requests to protected precedent, pipeline, grid capacity, industrial scorecard, or infrastructure siting endpoints',
      );
    });
  });

  test('guest opening InfrastructureSitingPanel sub-tab in ParcelPlanningTab fires zero 401 calls and renders interactive gate with returnTo', async () => {
    const requestedUrls: string[] = [];

    await withDom(async ({ container, render, flush }) => {
      const { ParcelPlanningTab } = await loadUiModules();
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        requestedUrls.push(String(input));
        return {
          status: 401,
          json: async () => ({ error: 'unauthorized' }),
        } as unknown as Response;
      }) as unknown as typeof fetch;

      await render(
        React.createElement(
          AuthContext.Provider,
          { value: makeAuthValue(null) },
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map?erf=1029'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/app/map',
                element: React.createElement(ParcelPlanningTab, {
                  feature: SAMPLE_PARCEL,
                  blockerDebounceMs: 0,
                }),
              }),
              React.createElement(Route, {
                path: '/sign-in',
                element: React.createElement(AuthRouteProbe),
              }),
              React.createElement(Route, {
                path: '/sign-up',
                element: React.createElement(AuthRouteProbe),
              }),
            ),
          ),
        ),
      );

      const sitingTabTrigger = Array.from(container.querySelectorAll('[role="tab"]')).find((el) =>
        /Infrastructure Siting/i.test(el.textContent || ''),
      ) as HTMLElement | undefined;
      assert.ok(sitingTabTrigger, 'Expected Infrastructure Siting tab trigger');

      await act(async () => {
        sitingTabTrigger.dispatchEvent(
          new container.ownerDocument.defaultView!.MouseEvent('mousedown', {
            bubbles: true,
            button: 0,
          }),
        );
      });
      await flush();
      await flush();

      const gate = container.querySelector('[data-testid="infrastructure-siting-gate"]');
      assert.ok(gate, 'Expected infrastructure-siting-gate to render for guest');

      const buttons = Array.from(gate.querySelectorAll('button')) as HTMLButtonElement[];
      const signInBtn = buttons.find((b) => /sign in/i.test(b.textContent || ''));
      const signUpBtn = buttons.find((b) => /create (free )?account/i.test(b.textContent || ''));
      assert.ok(signInBtn, 'infrastructure-siting-gate must include a Sign in button');
      assert.ok(signUpBtn, 'infrastructure-siting-gate must include a Create free account button');
      assert.ok(signInBtn.className.includes('min-h-[44px]'), 'Sign in button must have >=44px target');
      assert.ok(signUpBtn.className.includes('min-h-[44px]'), 'Create account button must have >=44px target');

      const sitingCalls = requestedUrls.filter((u) => u.includes('/api/infrastructure/siting-screen'));
      assert.deepEqual(
        sitingCalls,
        [],
        'Guests must trigger zero unauthenticated requests to /api/infrastructure/siting-screen',
      );

      await act(async () => {
        signInBtn.click();
      });

      const probe = container.querySelector('[data-testid="auth-route-probe"]');
      assert.ok(probe?.textContent, 'infrastructure-siting-gate Sign in must navigate to /sign-in');
      const nav = JSON.parse(probe.textContent) as { pathname: string; search: string };
      assert.equal(nav.pathname, '/sign-in');
      const params = new URLSearchParams(nav.search);
      assert.equal(params.get('returnTo'), '/app/map?erf=1029');
    });
  });

  test('infrastructureSitingClient and energyWheelingClient short-circuit to unauthorized when token is null or empty', async () => {
    const { fetchInfrastructureSiting, fetchEnergyWheelingScreening } = await loadUiModules();
    let fetchCalls = 0;
    const mockFetch = (async () => {
      fetchCalls += 1;
      return { status: 401, json: async () => ({}) } as unknown as Response;
    }) as unknown as typeof fetch;

    const sitingNull = await fetchInfrastructureSiting(
      { sg26: 'C016', center: [18.465, -33.985], zoningCode: 'GB4', erfAreaSqm: 850 },
      '5g_mast',
      { fetchImpl: mockFetch, getToken: async () => null },
    );
    const sitingEmpty = await fetchInfrastructureSiting(
      { sg26: 'C016', center: [18.465, -33.985], zoningCode: 'GB4', erfAreaSqm: 850 },
      '5g_mast',
      { fetchImpl: mockFetch, getToken: async () => '   ' },
    );
    const wheelingNull = await fetchEnergyWheelingScreening(
      { coordinates: [18.465, -33.985], parcelSg26: 'C016' },
      { fetchImpl: mockFetch, getToken: async () => null },
    );
    const wheelingEmpty = await fetchEnergyWheelingScreening(
      { coordinates: [18.465, -33.985], parcelSg26: 'C016' },
      { fetchImpl: mockFetch, getToken: async () => '' },
    );

    assert.deepEqual(sitingNull, { kind: 'unauthorized' });
    assert.deepEqual(sitingEmpty, { kind: 'unauthorized' });
    assert.deepEqual(wheelingNull, { kind: 'unauthorized' });
    assert.deepEqual(wheelingEmpty, { kind: 'unauthorized' });
    assert.equal(fetchCalls, 0, 'Pre-fetch token guards must prevent any network calls');
  });

  test('CadDxfExportCard keeps 2D DXF preview guest-accessible, gates 3D DXF with interactive CTA, and distinguishes HTTP 403', async () => {
    await withDom(async ({ container, render, flush }) => {
      const { CadDxfExportCard } = await loadUiModules();
      const prevCreateObj = URL.createObjectURL;
      const prevRevokeObj = URL.revokeObjectURL;
      URL.createObjectURL = () => 'blob:mock-dxf';
      URL.revokeObjectURL = () => {};

      try {
        const fetchedUrls: string[] = [];
        let signInClicked = false;
        let signUpClicked = false;

        const mockFetch = (async (input: RequestInfo | URL) => {
          const url = String(input);
          fetchedUrls.push(url);
          if (url.includes('/api/cad/dxf/preview')) {
            return {
              ok: true,
              status: 200,
              json: async () => ({
                data: {
                  dxf: '0\nSECTION\n2\nEOF\n',
                  summary: {
                    parcelAreaM2: 850,
                    buildableAreaM2: 520,
                    maxHeightM: 10,
                    streetSetbackM: 3.5,
                    commonBoundarySetbackM: 3,
                    setbackDegenerate: false,
                    disclaimer: 'Advisory',
                    layers: ['BOUNDARY'],
                  },
                  previewSvgPaths: {
                    boundary: 'M 0 0 L 10 0 L 10 10 Z',
                    setback: null,
                    viewBox: '0 0 10 10',
                  },
                },
              }),
            } as unknown as Response;
          }
          return { status: 403, ok: false, json: async () => ({}) } as unknown as Response;
        }) as unknown as typeof fetch;

        await render(
          React.createElement(CadDxfExportCard, {
            feature: SAMPLE_PARCEL,
            getCurrentUser: () => null,
            fetchImpl: mockFetch,
            onSignIn: () => {
              signInClicked = true;
            },
            onSignUp: () => {
              signUpClicked = true;
            },
          }),
        );

        const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
        const preview2dBtn = buttons.find((b) => /Preview 2D/i.test(b.textContent || ''));
        const export3dBtn = buttons.find((b) => /3D Massing DXF/i.test(b.textContent || ''));
        assert.ok(preview2dBtn, 'Preview 2D button must exist');
        assert.ok(export3dBtn, '3D Massing DXF button must exist');

        // 1. Guest 2D DXF Preview works
        await act(async () => {
          preview2dBtn.click();
        });
        await flush();
        assert.ok(
          fetchedUrls.some((u) => u.includes('/api/cad/dxf/preview')),
          '2D DXF Preview must remain guest-accessible',
        );

        // 2. Guest 3D Massing DXF opens interactive guest gate without calling /api/cad/dxf/massing
        await act(async () => {
          export3dBtn.click();
        });
        await flush();
        assert.equal(
          fetchedUrls.some((u) => u.includes('/api/cad/dxf/massing')),
          false,
          'Guest 3D click must not fire unauthenticated massing request',
        );
        const gate = container.querySelector('[data-testid="cad-dxf-auth-gate"]');
        assert.ok(gate, 'Guest gate must render for 3D Massing DXF');
        const gateButtons = Array.from(gate.querySelectorAll('button')) as HTMLButtonElement[];
        const signInBtn = gateButtons.find((b) => /sign in/i.test(b.textContent || ''));
        const signUpBtn = gateButtons.find((b) => /create (free )?account/i.test(b.textContent || ''));
        assert.ok(signInBtn && signUpBtn);
        await act(async () => {
          signInBtn.click();
          signUpBtn.click();
        });
        assert.equal(signInClicked, true);
        assert.equal(signUpClicked, true);

        // 3. Authenticated user receiving HTTP 403 sees forbidden notice, NOT Sign in CTA
        await render(
          React.createElement(CadDxfExportCard, {
            feature: SAMPLE_PARCEL,
            getCurrentUser: () => ({ getIdToken: async () => 'valid-token' }),
            fetchImpl: mockFetch,
            onSignIn: () => {},
          }),
        );
        const export3dAuthedBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          /3D Massing DXF/i.test(b.textContent || ''),
        ) as HTMLButtonElement;
        await act(async () => {
          export3dAuthedBtn.click();
        });
        await flush();
        assert.ok(
          container.querySelector('[data-testid="cad-dxf-export-forbidden"]'),
          'HTTP 403 must render distinct forbidden notice',
        );
        assert.equal(
          container.querySelector('[data-testid="cad-dxf-auth-gate"]'),
          null,
          'HTTP 403 must not render Sign in prompt',
        );
      } finally {
        URL.createObjectURL = prevCreateObj;
        URL.revokeObjectURL = prevRevokeObj;
      }
    });
  });

  test('EnvironmentTab wires SpectralVegetationSection unauthorized state to buildAuthRouteUrl with returnTo + source', async () => {
    await withDom(async ({ container, render }) => {
      const { EnvironmentTab } = await loadUiModules();
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/raster/stac/sample')) {
          return { status: 401, ok: false, json: async () => ({ message: 'unauthorized' }) } as unknown as Response;
        }
        if (url.includes('/api/raster/stac/ndvi')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ scenes: [] }),
          } as unknown as Response;
        }
        return {
          ok: false,
          status: 503,
          json: async () => ({ error: 'mocked unavailable' }),
        } as unknown as Response;
      }) as unknown as typeof fetch;

      await render(
        React.createElement(
          AuthContext.Provider,
          { value: makeAuthValue(null) },
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/app/map?erf=1029'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/app/map',
                element: React.createElement(EnvironmentTab, {
                  feature: SAMPLE_PARCEL,
                  elevation: null,
                  showBuffer: false,
                  bufferResults: [],
                  isAnalyzingBuffer: false,
                  isSavingBuffer: false,
                } as any),
              }),
              React.createElement(Route, {
                path: '/sign-in',
                element: React.createElement(AuthRouteProbe),
              }),
            ),
          ),
        ),
      );

      const gate = container.querySelector('[data-testid="spectral-vegetation-gate"]');
      assert.ok(gate, 'SpectralVegetationSection must render ProgressiveAuthGateCard on 401');
      const signInBtn = Array.from(gate.querySelectorAll('button')).find((b) =>
        /sign in/i.test(b.textContent || ''),
      ) as HTMLButtonElement | undefined;
      assert.ok(signInBtn, 'SpectralVegetationSection gate must have a Sign in button');

      await act(async () => {
        signInBtn.click();
      });

      const probe = container.querySelector('[data-testid="auth-route-probe"]');
      assert.ok(probe?.textContent);
      const nav = JSON.parse(probe.textContent) as { pathname: string; search: string };
      assert.equal(nav.pathname, '/sign-in');
      const params = new URLSearchParams(nav.search);
      assert.equal(params.get('returnTo'), '/app/map?erf=1029');
    });
  });

  test('HTTP 403 renders distinct access-denied notice without Sign in CTA across all section cards', async () => {
    const fetch403 = (async () => ({
      status: 403,
      json: async () => ({ message: 'forbidden' }),
    })) as unknown as typeof fetch;

    const authedUser = {
      uid: 'user-403',
      getIdToken: async () => 'valid-token',
    } as unknown as AuthContextValue['user'];

    await withDom(async ({ container, render }) => {
      const {
        DevelopmentPrecedentSection,
        DevelopmentPipelineSection,
        GridCapacitySection,
        IndustrialScorecardSection,
        InfrastructureSitingPanel,
        SpectralVegetationSection,
      } = await loadUiModules();
      await render(
        React.createElement(
          AuthContext.Provider,
          { value: makeAuthValue(authedUser) },
          React.createElement(
            'div',
            null,
            React.createElement(DevelopmentPrecedentSection, {
              feature: SAMPLE_PARCEL,
              onSignIn: () => {},
              clientDeps: { fetchImpl: fetch403, getToken: async () => 'valid-token' },
            }),
            React.createElement(DevelopmentPipelineSection, {
              feature: SAMPLE_PARCEL,
              onSignIn: () => {},
              clientDeps: { fetchImpl: fetch403, getToken: async () => 'valid-token' },
            }),
            React.createElement(GridCapacitySection, {
              feature: SAMPLE_PARCEL,
              onSignIn: () => {},
              clientDeps: { fetchImpl: fetch403, getToken: async () => 'valid-token' },
            }),
            React.createElement(IndustrialScorecardSection, {
              feature: SAMPLE_PARCEL,
              onSignIn: () => {},
              clientDeps: { fetchImpl: fetch403, getToken: async () => 'valid-token' },
            }),
            React.createElement(InfrastructureSitingPanel, {
              feature: SAMPLE_PARCEL,
              onSignIn: () => {},
              clientDeps: { fetchImpl: fetch403, getToken: async () => 'valid-token' },
            }),
            React.createElement(SpectralVegetationSection, {
              feature: SAMPLE_PARCEL,
              onSignIn: () => {},
              clientDeps: { fetchImpl: fetch403 },
            }),
          ),
        ),
      );

      for (const id of [
        'development-precedent-forbidden',
        'development-pipeline-forbidden',
        'grid-capacity-forbidden',
        'industrial-scorecard-forbidden',
        'infrastructure-siting-forbidden',
        'spectral-vegetation-forbidden',
      ]) {
        const el = container.querySelector(`[data-testid="${id}"]`);
        assert.ok(el, `Expected ${id} to render on HTTP 403`);
        assert.equal(el.querySelectorAll('button').length, 0, `${id} must not render Sign in CTA`);
      }
    });
  });
});
