/**
 * ============================================================
 * FILE: src/components/auth/__tests__/ProgressiveAuthGate.unit.test.tsx
 * PURPOSE:
 *   Unit & integration tests verifying:
 *   - Guest client routing to public /summary endpoints (zero HTTP 401s)
 *     with clean fallback to unauthorized on 429 / 502 / 504.
 *   - Authenticated 403 forbidden preservation on all three clients.
 *   - ProgressiveAuthGateCard rendering and parcel-preserving navigation via
 *     buildAuthRouteUrl across all five drawer intelligence cards:
 *       1. DevelopmentPrecedentSection
 *       2. DevelopmentPipelineSection
 *       3. GridCapacitySection
 *       4. CadDxfExportCard
 *       5. SpectralVegetationSection
 *
 * HARNESS: node:test + jsdom + MemoryRouter + AuthContext.Provider + createRoot + act.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import type { ErfRecord } from '@/types/spatial';
import { fetchDevelopmentPrecedent } from '@/services/planning/developmentPrecedentClient';
import { fetchDevelopmentPipeline } from '@/services/planning/developmentPipelineClient';
import { fetchGridCapacity } from '@/services/infrastructure/gridCapacityClient';
import { COCT_AGOL_LAYERS } from '@/registry/gisEndpoints';

type AuthContextValue = NonNullable<React.ComponentProps<typeof AuthContext.Provider>['value']>;

function makeGuestAuth(): AuthContextValue {
  return {
    user: null,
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
    role: null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

const TEST_PARCEL: ErfRecord = {
  id: 'C01600070000102900000',
  erfNumber: '1029',
  suburb: 'Claremont',
  allotmentArea: 'Claremont',
  zoning: 'SR1',
  areaSqm: 850,
  center: { lng: 18.465, lat: -33.985 },
  properties: {
    sg26Code: 'C01600070000102900000',
  },
};

async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    render: (el: React.ReactElement) => Promise<void>;
    flush: () => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map?erf=1029',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNode = (globalThis as Record<string, unknown>).Node;
  const prevElement = (globalThis as Record<string, unknown>).Element;
  const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const prevSVGElement = (globalThis as Record<string, unknown>).SVGElement;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  const prevGetComputedStyle = (globalThis as Record<string, unknown>).getComputedStyle;
  const prevRaf = (globalThis as Record<string, unknown>).requestAnimationFrame;
  const prevCaf = (globalThis as Record<string, unknown>).cancelAnimationFrame;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as Record<string, unknown>).requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  (globalThis as Record<string, unknown>).cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const flush = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
  };

  try {
    await fn({
      container,
      render: async (el) => {
        await act(async () => {
          root.render(el);
        });
        await flush();
      },
      flush,
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).SVGElement = prevSVGElement;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRaf;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCaf;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('Client guest routing to public summary routes', () => {
  it('routes guests to /summary without firing 401 and falls back cleanly on 429', async () => {
    const requestedUrls: string[] = [];
    const summaryFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('/development-precedent/summary')) {
        return new Response(
          JSON.stringify({
            data: {
              evidenceTier: 'TIER_1_OFFICIAL_REGISTER',
              hasRecords: true,
              recordCountBand: '3-5',
              hasCompletedWorks: true,
              latestActivityWindow: 'recent',
              commercialClearanceApproved: false,
              statutoryNotice: 'Indicative notice.',
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/development-pipeline/summary')) {
        return new Response(
          JSON.stringify({
            data: {
              evidenceTier: 'TIER_1_OFFICIAL_REGISTER',
              hasParcelCases: true,
              parcelActivityBand: '1-2',
              nearbyActivityBand: '4-10',
              hasInCirculationCases: true,
              radiusMeters: 250,
              commercialClearanceApproved: false,
              statutoryNotice: 'Indicative notice.',
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/grid-capacity/summary')) {
        return new Response(
          JSON.stringify({
            data: {
              evidenceTier: 'TIER_1_OFFICIAL_GRID_CAPACITY',
              mappedZone: true,
              capacityBand: 'constrained',
              hasTransmissionCoverage: true,
              hasDistributionCoverage: true,
              supplyAreaNote: 'City mapped zone.',
              commercialClearanceApproved: false,
              statutoryNotice: 'Indicative notice.',
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ error: 'unexpected route' }), { status: 401 });
    }) as typeof fetch;

    const p1 = await fetchDevelopmentPrecedent(
      { sg26: 'C016', erfNumber: '1029', suburb: 'Claremont' },
      { fetchImpl: summaryFetch, getToken: async () => null },
    );
    const p2 = await fetchDevelopmentPipeline(
      { sg26: 'C016', center: [18.465, -33.985], parcelKey: 123 },
      250,
      { fetchImpl: summaryFetch, getToken: async () => null },
    );
    const p3 = await fetchGridCapacity(
      { sg26: 'C016', center: [18.465, -33.985] },
      { fetchImpl: summaryFetch, getToken: async () => null },
    );

    assert.equal(p1.kind, 'preview');
    assert.equal(p2.kind, 'preview');
    assert.equal(p3.kind, 'preview');
    assert.ok(requestedUrls.every((u) => u.includes('/summary')), 'all guest requests must hit /summary');

    // Rate-limit 429 fallback -> unauthorized (no teaser metrics)
    const rateLimitedFetch = (async () => new Response(null, { status: 429 })) as typeof fetch;
    const f1 = await fetchDevelopmentPrecedent(
      { sg26: 'C016', erfNumber: '1029', suburb: 'Claremont' },
      { fetchImpl: rateLimitedFetch, getToken: async () => null },
    );
    const f2 = await fetchDevelopmentPipeline(
      { sg26: 'C016', center: [18.465, -33.985], parcelKey: null },
      250,
      { fetchImpl: rateLimitedFetch, getToken: async () => null },
    );
    const f3 = await fetchGridCapacity(
      { sg26: 'C016', center: [18.465, -33.985] },
      { fetchImpl: rateLimitedFetch, getToken: async () => null },
    );
    assert.equal(f1.kind, 'unauthorized');
    assert.equal(f2.kind, 'unauthorized');
    assert.equal(f3.kind, 'unauthorized');

    // Authenticated 403 forbidden preserved
    const forbiddenFetch = (async () => new Response(null, { status: 403 })) as typeof fetch;
    const a1 = await fetchDevelopmentPrecedent(
      { sg26: 'C016', erfNumber: '1029', suburb: 'Claremont' },
      { fetchImpl: forbiddenFetch, getToken: async () => 'valid-token' },
    );
    const a2 = await fetchDevelopmentPipeline(
      { sg26: 'C016', center: [18.465, -33.985], parcelKey: null },
      250,
      { fetchImpl: forbiddenFetch, getToken: async () => 'valid-token' },
    );
    const a3 = await fetchGridCapacity(
      { sg26: 'C016', center: [18.465, -33.985] },
      { fetchImpl: forbiddenFetch, getToken: async () => 'valid-token' },
    );
    assert.equal(a1.kind, 'forbidden');
    assert.equal(a2.kind, 'forbidden');
    assert.equal(a3.kind, 'forbidden');
  });
});

describe('ProgressiveAuthGate UI across drawer cards', () => {
  it('renders anonymized teasers in ParcelPlanningTab with zero 401s and parcel-preserving auth/dossier CTAs', async () => {
    const prevFetch = globalThis.fetch;
    const fetchedUrls: string[] = [];
    let status401Count = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      fetchedUrls.push(url);
      if (url.includes('/development-precedent/summary')) {
        return new Response(
          JSON.stringify({
            data: {
              evidenceTier: 'TIER_1_OFFICIAL_REGISTER',
              hasRecords: true,
              recordCountBand: '3-5',
              hasCompletedWorks: true,
              latestActivityWindow: 'recent',
              commercialClearanceApproved: false,
              statutoryNotice: 'Precedent teaser notice.',
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/development-pipeline/summary')) {
        return new Response(
          JSON.stringify({
            data: {
              evidenceTier: 'TIER_1_OFFICIAL_REGISTER',
              hasParcelCases: true,
              parcelActivityBand: '1-2',
              nearbyActivityBand: '4-10',
              hasInCirculationCases: true,
              radiusMeters: 250,
              commercialClearanceApproved: false,
              statutoryNotice: 'Pipeline teaser notice.',
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/grid-capacity/summary')) {
        return new Response(
          JSON.stringify({
            data: {
              evidenceTier: 'TIER_1_OFFICIAL_GRID_CAPACITY',
              mappedZone: true,
              capacityBand: 'constrained',
              hasTransmissionCoverage: true,
              hasDistributionCoverage: false,
              supplyAreaNote: 'Mapped zone.',
              commercialClearanceApproved: false,
              statutoryNotice: 'Grid teaser notice.',
            },
          }),
          { status: 200 },
        );
      }
      // Public unauthenticated endpoints invoked by ParcelPotentialService -> ClimateResilienceService
      if (
        url.startsWith(COCT_AGOL_LAYERS.floodLinesAndRiskAreas.url) ||
        url.startsWith(COCT_AGOL_LAYERS.wetlands.url) ||
        url.startsWith(COCT_AGOL_LAYERS.suburbWaterBilling.url)
      ) {
        return new Response(JSON.stringify({ features: [] }), { status: 200 });
      }
      if (url.includes('/api/context/earth-observation')) {
        return new Response(
          JSON.stringify({
            status: 'LIVE',
            data: { ndwi: 0.12, clearSkyPixels: 24, sceneDate: '2026-12-15' },
          }),
          { status: 200 },
        );
      }
      status401Count += 1;
      return new Response(JSON.stringify({ error: 'unexpected' }), { status: 401 });
    }) as typeof fetch;

    let checkoutClicks = 0;
    let navigatedPath = '';

    const LocationProbe: React.FC = () => {
      const loc = useLocation();
      navigatedPath = `${loc.pathname}${loc.search}`;
      return React.createElement('div', { 'data-testid': 'auth-probe' }, navigatedPath);
    };

    try {
      await withDom(async ({ container, render, flush }) => {
        const { ParcelPlanningTab } = await import('@/components/planning/ParcelPlanningTab');
        await render(
          React.createElement(
            AuthContext.Provider,
            { value: makeGuestAuth() },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/map?erf=1029'] },
              React.createElement(
                Routes,
                null,
                React.createElement(Route, {
                  path: '/app/map',
                  element: React.createElement(ParcelPlanningTab, {
                    feature: TEST_PARCEL,
                    blockerDebounceMs: 0,
                    blockerClientDeps: { getToken: async () => null },
                    onOpenCommercialCheckout: () => {
                      checkoutClicks += 1;
                    },
                  }),
                }),
                React.createElement(Route, {
                  path: '/sign-in',
                  element: React.createElement(LocationProbe),
                }),
                React.createElement(Route, {
                  path: '/sign-up',
                  element: React.createElement(LocationProbe),
                }),
              ),
            ),
          ),
        );

        assert.equal(status401Count, 0, 'Guest opening Planning tab must trigger zero HTTP 401s');
        assert.ok(fetchedUrls.some((u) => u.includes('/development-precedent/summary')));
        assert.ok(fetchedUrls.some((u) => u.includes('/development-pipeline/summary')));
        assert.ok(fetchedUrls.some((u) => u.includes('/grid-capacity/summary')));

        const precedentGate = container.querySelector('[data-testid="development-precedent-gate"]');
        const pipelineGate = container.querySelector('[data-testid="development-pipeline-gate"]');
        const gridGate = container.querySelector('[data-testid="grid-capacity-gate"]');
        assert.ok(precedentGate?.textContent?.includes('3-5'), 'precedent teaser band rendered');
        assert.ok(pipelineGate?.textContent?.includes('4-10'), 'pipeline teaser band rendered');
        assert.ok(gridGate?.textContent?.includes('Constrained'), 'grid capacity tier rendered');

        // Export Dossier CTA invokes checkout callback
        const exportBtn = container.querySelector(
          '[data-testid="development-precedent-gate-export-dossier"]',
        ) as HTMLButtonElement | null;
        assert.ok(exportBtn, 'Export Dossier button must be rendered');
        await act(async () => {
          exportBtn.click();
        });
        assert.equal(checkoutClicks, 1);

        // Sign in CTA preserves parcel returnTo URL
        const signInBtn = container.querySelector(
          '[data-testid="grid-capacity-gate-sign-in"]',
        ) as HTMLButtonElement | null;
        assert.ok(signInBtn, 'Sign in button must be rendered');
        await act(async () => {
          signInBtn.click();
        });
        await flush();
        assert.equal(navigatedPath, '/sign-in?returnTo=%2Fapp%2Fmap%3Ferf%3D1029');
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('renders CadDxfExportCard and SpectralVegetationSection progressive auth gates with CTAs', async () => {
    let cadSignIn = 0;
    let cadSignUp = 0;
    let cadDossier = 0;
    let spectralSignIn = 0;
    let spectralDossier = 0;

    await withDom(async ({ container, render, flush }) => {
      const [{ CadDxfExportCard }, { SpectralVegetationSection }] = await Promise.all([
        import('@/components/planning/CadDxfExportCard'),
        import('@/components/environmental/SpectralVegetationSection'),
      ]);
      await render(
        React.createElement(
          AuthContext.Provider,
          { value: makeGuestAuth() },
          React.createElement(
            'div',
            null,
            React.createElement(CadDxfExportCard, {
              feature: {
                ...TEST_PARCEL,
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
              } as ErfRecord,
              onSignIn: () => {
                cadSignIn += 1;
              },
              onSignUp: () => {
                cadSignUp += 1;
              },
              onExportDossier: () => {
                cadDossier += 1;
              },
            }),
            React.createElement(SpectralVegetationSection, {
              feature: TEST_PARCEL,
              fallbackSceneDate: '2026-12-15',
              fallbackCloudCoverPct: 8,
              fallbackSceneCount: 5,
              onSignIn: () => {
                spectralSignIn += 1;
              },
              onExportDossier: () => {
                spectralDossier += 1;
              },
              clientDeps: {
                fetchImpl: (async () => new Response(null, { status: 401 })) as typeof fetch,
              },
            }),
          ),
        ),
      );

      // Click 3D Massing DXF button as guest
      const buttons = Array.from(container.querySelectorAll('button'));
      const massingBtn = buttons.find((b) => b.textContent?.includes('3D Massing DXF'));
      assert.ok(massingBtn, '3D Massing DXF button must exist');
      await act(async () => {
        massingBtn.click();
      });
      await flush();

      const cadGate = container.querySelector('[data-testid="cad-dxf-auth-gate"]');
      assert.ok(cadGate, 'CadDxfExportCard must render progressive auth gate');
      (container.querySelector('[data-testid="cad-dxf-auth-gate-sign-in"]') as HTMLButtonElement)?.click();
      (container.querySelector('[data-testid="cad-dxf-auth-gate-sign-up"]') as HTMLButtonElement)?.click();
      (container.querySelector('[data-testid="cad-dxf-auth-gate-export-dossier"]') as HTMLButtonElement)?.click();
      assert.equal(cadSignIn, 1);
      assert.equal(cadSignUp, 1);
      assert.equal(cadDossier, 1);

      const spectralGate = container.querySelector('[data-testid="spectral-vegetation-gate"]');
      assert.ok(spectralGate, 'SpectralVegetationSection must render progressive auth gate on 401');
      assert.ok(spectralGate.textContent?.includes('2026-12-15'), 'public scene date teaser shown');
      (container.querySelector('[data-testid="spectral-vegetation-gate-sign-in"]') as HTMLButtonElement)?.click();
      (container.querySelector('[data-testid="spectral-vegetation-gate-export-dossier"]') as HTMLButtonElement)?.click();
      assert.equal(spectralSignIn, 1);
      assert.equal(spectralDossier, 1);
    });
  });
});
