/**
 * ============================================================
 * FILE: src/pages/app/__tests__/AreaDetailPage.unit.test.tsx
 * PURPOSE:
 *   Unit and integration tests covering AreaDetailPage Compare handoff,
 *   /api/suburbs HTTP 429/502/504/network error + Retry vs HTTP 200 not-found
 *   states, removal of the stale DEMO banner and Population & Density row,
 *   opt-in POST /api/analytics/area-summary behavior, bbox validation, and
 *   ComparePage ?areas= URL hydration + per-column retry.
 *
 * HARNESS: jsdom + React createRoot + MemoryRouter + CompareProvider (node:test).
 * ============================================================
 */

import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { terminate } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db } from '@/lib/firebase';
import { AuthContext, AuthProvider } from '@/contexts/AuthContext';
import { CompareProvider, COMPARE_STORAGE_KEY, useCompareState } from '@/contexts/CompareContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import { computeValidatedSuburbBbox } from '@/utils/suburbLookup';

const SAMPLE_POLYGON: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.37, -33.96],
      [18.39, -33.96],
      [18.39, -33.94],
      [18.37, -33.94],
      [18.37, -33.96],
    ],
  ],
};

async function withDom(
  url: string,
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    render: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url,
  });

  const domGlobalKeys = [
    'window',
    'document',
    'localStorage',
    'Event',
    'MouseEvent',
    'KeyboardEvent',
    'Node',
    'Element',
    'HTMLElement',
    'SVGElement',
    'Document',
    'getComputedStyle',
  ] as const;

  const prevGlobals = new Map<string, unknown>();
  for (const key of domGlobalKeys) {
    prevGlobals.set(key, (globalThis as Record<string, unknown>)[key]);
    if (key === 'window') {
      (globalThis as Record<string, unknown>)[key] = dom.window;
    } else {
      (globalThis as Record<string, unknown>)[key] = (dom.window as unknown as Record<string, unknown>)[key];
    }
  }
  const prevRAF = (globalThis as Record<string, unknown>).requestAnimationFrame;
  const prevCAF = (globalThis as Record<string, unknown>).cancelAnimationFrame;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0);
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) => clearTimeout(id);
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const render = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ dom, container, render });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of domGlobalKeys) {
      (globalThis as Record<string, unknown>)[key] = prevGlobals.get(key);
    }
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRAF;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCAF;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

function makeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function createMockAuthValue(authenticated: boolean) {
  return {
    user: authenticated ? ({ uid: 'test-uid', email: 'tester@capewise.co.za' } as User) : null,
    claims: authenticated ? { tenantId: 'tenant-1', role: 'standard_user' } : null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => ({ uid: 'test-uid' } as User),
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => authenticated,
    role: authenticated ? 'standard_user' : null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

async function createAreaDetailElement(
  initialEntry: string,
  extraChild?: React.ReactElement,
  options?: { authenticated?: boolean },
): Promise<React.ReactElement> {
  const { AreaDetailPage } = await import('../AreaDetailPage');
  const authenticated = options?.authenticated ?? true;
  return React.createElement(
    AuthContext.Provider,
    { value: createMockAuthValue(authenticated) },
    React.createElement(
      ConnectionHealthProvider,
      null,
      React.createElement(
        CompareProvider,
        { autoHydrate: false },
        extraChild ?? null,
        React.createElement(
          MemoryRouter,
          { initialEntries: [initialEntry] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/app/areas/:areaId',
              element: React.createElement(AreaDetailPage),
            }),
            React.createElement(Route, {
              path: '/sign-in',
              element: React.createElement('div', { 'data-testid': 'sign-in-page' }, 'Sign In Page'),
            }),
          ),
        ),
      ),
    ),
  );
}

describe('computeValidatedSuburbBbox guardrails', () => {
  it('computes valid EPSG:4326 bounding box for suburb polygons and rejects missing, oversized, or [0, 0] bounds', () => {
    const valid = computeValidatedSuburbBbox(SAMPLE_POLYGON);
    assert.strictEqual(valid.ok, true);
    if (valid.ok) {
      assert.deepStrictEqual(valid.bbox, [18.37, -33.96, 18.39, -33.94]);
    }

    const missing = computeValidatedSuburbBbox(undefined);
    assert.strictEqual(missing.ok, false);

    const oversized = computeValidatedSuburbBbox({
      type: 'Polygon',
      coordinates: [
        [
          [16.0, -35.0],
          [19.5, -35.0],
          [19.5, -32.0],
          [16.0, -32.0],
          [16.0, -35.0],
        ],
      ],
    });
    assert.strictEqual(oversized.ok, false);

    const zeroCenter = computeValidatedSuburbBbox({
      type: 'Polygon',
      coordinates: [
        [
          [-0.1, -0.1],
          [0.1, -0.1],
          [0.1, 0.1],
          [-0.1, 0.1],
          [-0.1, -0.1],
        ],
      ],
    });
    assert.strictEqual(zeroCenter.ok, false);
  });
});

describe('AreaDetailPage Compare handoff, error/retry, and opt-in area summary', () => {
  it('passes displayAreaName and hydrated GV2025 metrics to Compare, omits Population & Density, and never auto-calls area-summary on load', async () => {
    const originalFetch = globalThis.fetch;
    let summaryCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/analytics/area-summary')) {
        summaryCalls += 1;
        return makeJsonResponse({
          success: true,
          summary: 'Camps Bay Ext 2 features coastal residential corridors and strong arterial access.',
          data: {
            bbox: [18.37, -33.96, 18.39, -33.94],
            bigquery: 'Found 142 OpenStreetMap features in this area. Types include: road, park, school.',
          },
        });
      }
      if (url.includes('/api/suburbs')) {
        return makeJsonResponse({
          suburbs: [
            {
              suburb: 'CAMPS BAY EXT 2',
              medianValueZar: 14_500_000,
              zarPerSqm: 52_000,
              propertyCount: 420,
              valueChangePct: 11.4,
              provenanceBadge: 'GV2025',
              geometry: SAMPLE_POLYGON,
            },
          ],
          source: 'City of Cape Town Open Data Portal — GV2025',
        });
      }
      return makeJsonResponse({}, 404);
    }) as typeof fetch;

    try {
      await withDom('http://localhost/app/areas/camps-bay-ext-2', async ({ dom, container, render }) => {
        dom.window.localStorage.removeItem(COMPARE_STORAGE_KEY);
        let compareApi: ReturnType<typeof useCompareState> | null = null;
        const Spy = () => {
          compareApi = useCompareState();
          return null;
        };

        await render(await createAreaDetailElement('/app/areas/camps-bay-ext-2', React.createElement(Spy)));

        await act(async () => {
          await new Promise((r) => setTimeout(r, 40));
        });

        assert.strictEqual(summaryCalls, 0, 'loading AreaDetailPage must NEVER call POST /api/analytics/area-summary');
        assert.ok(
          !container.textContent?.includes('Population & Density'),
          'unbacked Population & Density row must be removed',
        );
        assert.ok(
          !container.textContent?.includes('DEMO — area detail shell'),
          'stale DEMO banner must never render',
        );

        const compareBtn = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Compare',
        );
        assert.ok(compareBtn, 'must render Compare button');

        await act(async () => {
          compareBtn!.click();
        });

        assert.strictEqual(compareApi!.compareItems.length, 1);
        const added = compareApi!.compareItems[0];
        assert.strictEqual(added.id, 'camps-bay-ext-2');
        assert.strictEqual(added.type, 'area');
        assert.strictEqual(added.title, 'CAMPS BAY EXT 2');
        assert.strictEqual(added.data?.medianValueZar, 14_500_000);
        assert.strictEqual(added.data?.zarPerSqm, 52_000);
        assert.strictEqual(added.data?.propertyCount, 420);
        assert.strictEqual(added.data?.geometry, undefined, 'must not store raw polygon geometry in CompareItem.data');

        // Open Planning & Policy tab and click Generate Area Summary
        const planningTab = Array.from(container.querySelectorAll('[role="tab"]')).find((el) =>
          el.textContent?.includes('Planning & Policy'),
        ) as HTMLElement | undefined;
        assert.ok(planningTab, 'must render Planning & Policy tab');
        await act(async () => {
          planningTab!.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
          planningTab!.click();
        });

        assert.strictEqual(summaryCalls, 0, 'opening Planning tab must not auto-call area-summary');

        const generateBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Generate Area Summary'),
        );
        assert.ok(generateBtn && !generateBtn.disabled, 'Generate Area Summary button must be enabled for valid polygon');

        await act(async () => {
          generateBtn!.click();
          await new Promise((r) => setTimeout(r, 40));
        });

        assert.strictEqual(summaryCalls, 1, 'explicit click must call POST /api/analytics/area-summary once');
        assert.ok(
          container.textContent?.includes('Found 142 OpenStreetMap features'),
          'must render BigQuery OpenStreetMap feature summary',
        );
        assert.ok(
          container.textContent?.includes('coastal residential corridors'),
          'must render returned Gemini synthesis',
        );
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('distinguishes /api/suburbs HTTP 504 error with Retry from HTTP 200 not-found and handles 429 quota error on area-summary', async () => {
    const originalFetch = globalThis.fetch;
    let suburbAttempts = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/analytics/area-summary')) {
        return makeJsonResponse(
          { error: 'Daily AI quota exceeded for this workspace (25/25).' },
          429,
        );
      }
      if (url.includes('/api/suburbs')) {
        suburbAttempts += 1;
        if (suburbAttempts === 1) {
          return makeJsonResponse(
            {
              error: 'UPSTREAM_TIMEOUT',
              detail: 'The City of Cape Town valuation roll did not respond in time.',
            },
            504,
          );
        }
        return makeJsonResponse({
          suburbs: [
            {
              suburb: 'BO-KAAP',
              medianValueZar: 4_100_000,
              zarPerSqm: 35_000,
              propertyCount: 680,
              valueChangePct: 9.8,
              provenanceBadge: 'GV2025',
              geometry: SAMPLE_POLYGON,
            },
          ],
          source: 'City of Cape Town Open Data Portal — GV2025',
        });
      }
      return makeJsonResponse({}, 404);
    }) as typeof fetch;

    try {
      await withDom('http://localhost/app/areas/bo-kaap', async ({ dom, container, render }) => {
        await render(await createAreaDetailElement('/app/areas/bo-kaap'));

        await act(async () => {
          await new Promise((r) => setTimeout(r, 40));
        });

        assert.ok(
          !container.textContent?.includes('Area not found'),
          'HTTP 504 must NOT be masked as Area not found',
        );
        assert.ok(
          !container.textContent?.includes('DEMO — area detail shell'),
          'must never render DEMO banner on error',
        );

        const retryBtn = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Retry',
        );
        assert.ok(retryBtn, 'must render Retry button on /api/suburbs HTTP 504');

        await act(async () => {
          retryBtn!.click();
          await new Promise((r) => setTimeout(r, 40));
        });

        assert.strictEqual(suburbAttempts, 2, 'Retry must re-query /api/suburbs');
        assert.ok(
          container.textContent?.includes('Live Suburb Valuation Roll — BO-KAAP'),
          'must recover and display hydrated suburb after Retry',
        );

        // Open Infrastructure & Services tab and trigger 429 quota error
        const infraTab = Array.from(container.querySelectorAll('[role="tab"]')).find((el) =>
          el.textContent?.includes('Infrastructure & Services'),
        ) as HTMLElement | undefined;
        assert.ok(infraTab, 'must render Infrastructure & Services tab');
        await act(async () => {
          infraTab!.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
          infraTab!.click();
        });

        const generateBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Generate Area Summary'),
        );
        assert.ok(generateBtn, 'must render Generate Area Summary button in Infrastructure tab');

        await act(async () => {
          generateBtn!.click();
          await new Promise((r) => setTimeout(r, 40));
        });

        assert.ok(
          container.textContent?.includes('Workspace AI quota reached'),
          'HTTP 429 must surface quota-exceeded banner',
        );
        assert.ok(
          container.textContent?.includes('Daily AI quota exceeded'),
          'must surface server quota message',
        );
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('disables Generate Area Summary when matched suburb has no polygon geometry and reserves Area not found for HTTP 200 empty matches', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('unknown')) {
        return makeJsonResponse({ suburbs: [], source: 'GV2025' }, 200);
      }
      if (url.includes('/api/suburbs')) {
        return makeJsonResponse({
          suburbs: [
            {
              suburb: 'SEA POINT',
              medianValueZar: 6_200_000,
              zarPerSqm: 42_000,
              propertyCount: 3420,
              valueChangePct: 14.2,
              provenanceBadge: 'GV2025',
            },
          ],
          source: 'GV2025',
        });
      }
      return makeJsonResponse({}, 404);
    }) as typeof fetch;

    try {
      // 1. Suburb with no geometry disables Generate Area Summary
      await withDom('http://localhost/app/areas/sea-point', async ({ dom, container, render }) => {
        await render(await createAreaDetailElement('/app/areas/sea-point'));

        await act(async () => {
          await new Promise((r) => setTimeout(r, 40));
        });

        const planningTab = Array.from(container.querySelectorAll('[role="tab"]')).find((el) =>
          el.textContent?.includes('Planning & Policy'),
        ) as HTMLElement | undefined;
        await act(async () => {
          planningTab!.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
          planningTab!.click();
        });

        const generateBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Generate Area Summary'),
        );
        assert.ok(generateBtn, 'must render disabled Generate Area Summary button');
        assert.strictEqual(generateBtn!.disabled, true, 'must disable button when polygon geometry is absent');
        assert.ok(
          container.textContent?.includes('Spatial bounds unavailable'),
          'must explain that spatial bounds are unavailable',
        );
      });

      // 2. HTTP 200 empty match renders Area not found without DEMO banner
      await withDom('http://localhost/app/areas/unknown-suburb', async ({ container, render }) => {
        await render(await createAreaDetailElement('/app/areas/unknown-suburb'));

        await act(async () => {
          await new Promise((r) => setTimeout(r, 40));
        });

        assert.ok(container.textContent?.includes('Area not found'), 'HTTP 200 empty match must show Area not found');
        assert.ok(
          !container.textContent?.includes('DEMO — area detail shell'),
          'must never render DEMO banner on not-found state',
        );
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('renders public suburb stats for guests without authenticated calls and gates area-summary and workspace actions behind sign-in prompts', async () => {
    const originalFetch = globalThis.fetch;
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      if (url.includes('/api/suburbs')) {
        return makeJsonResponse({
          suburbs: [
            {
              suburb: 'CLAREMONT',
              medianValueZar: 5_400_000,
              zarPerSqm: 32_000,
              propertyCount: 2100,
              valueChangePct: 8.6,
              provenanceBadge: 'GV2025',
              geometry: SAMPLE_POLYGON,
            },
          ],
          source: 'City of Cape Town Open Data Portal — GV2025',
        });
      }
      return makeJsonResponse({ error: 'Unauthorized' }, 401);
    }) as typeof fetch;

    try {
      await withDom('http://localhost/app/areas/claremont', async ({ dom, container, render }) => {
        dom.window.localStorage.removeItem(COMPARE_STORAGE_KEY);
        let compareApi: ReturnType<typeof useCompareState> | null = null;
        let signInLocationState: unknown = null;

        const CompareSpy = () => {
          compareApi = useCompareState();
          return null;
        };

        const { AreaDetailPage } = await import('../AreaDetailPage');
        const SignInSpy = () => {
          const loc = useLocation();
          signInLocationState = loc.state;
          return React.createElement('div', { 'data-testid': 'sign-in-page' }, 'Sign In Page');
        };

        await render(
          React.createElement(
            AuthContext.Provider,
            { value: createMockAuthValue(false) },
            React.createElement(
              ConnectionHealthProvider,
              null,
              React.createElement(
                CompareProvider,
                { autoHydrate: false },
                React.createElement(CompareSpy),
                React.createElement(
                  MemoryRouter,
                  { initialEntries: ['/app/areas/claremont'] },
                  React.createElement(
                    Routes,
                    null,
                    React.createElement(Route, {
                      path: '/app/areas/:areaId',
                      element: React.createElement(AreaDetailPage),
                    }),
                    React.createElement(Route, {
                      path: '/sign-in',
                      element: React.createElement(SignInSpy),
                    }),
                  ),
                ),
              ),
            ),
          ),
        );

        await act(async () => {
          await new Promise((r) => setTimeout(r, 40));
        });

        assert.ok(
          container.textContent?.includes('Live Suburb Valuation Roll — CLAREMONT'),
          'guest should see public suburb stats from GET /api/suburbs',
        );
        assert.ok(
          requestedUrls.every((u) => !u.includes('/api/analytics/area-summary') && !u.includes('/api/bookmarks') && !u.includes('/api/projects')),
          `guest load must not call authenticated endpoints; saw ${JSON.stringify(requestedUrls)}`,
        );

        // Clicking Compare as a guest must NOT mutate compare state and must render inline guestPromptAction banner
        const compareBtn = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Compare',
        );
        assert.ok(compareBtn, 'must render Compare button for guests');
        await act(async () => {
          compareBtn!.click();
        });

        assert.strictEqual(
          compareApi!.compareItems.length,
          0,
          'clicking Compare as a guest must not call addToCompare or populate CompareTray',
        );
        const statusBanner = container.querySelector('[role="status"]');
        assert.ok(statusBanner, 'must render inline guestPromptAction status banner on guest Compare click');
        assert.ok(
          statusBanner!.textContent?.includes('Sign in to compare this area'),
          'inline banner must explain that comparing areas requires sign-in',
        );
        const bannerSignInLink = Array.from(statusBanner!.querySelectorAll('a')).find(
          (a) => a.getAttribute('href') === '/sign-in',
        );
        const bannerSignUpLink = Array.from(statusBanner!.querySelectorAll('a')).find(
          (a) => a.getAttribute('href') === '/sign-up',
        );
        assert.ok(bannerSignInLink, 'inline guestPromptAction banner must render /sign-in link');
        assert.ok(bannerSignUpLink, 'inline guestPromptAction banner must render /sign-up link');

        // Open Planning & Policy tab — should show sign-in prompt instead of calling POST /api/analytics/area-summary
        const planningTab = Array.from(container.querySelectorAll('[role="tab"]')).find((el) =>
          el.textContent?.includes('Planning & Policy'),
        ) as HTMLElement | undefined;
        assert.ok(planningTab, 'must render Planning & Policy tab');
        await act(async () => {
          planningTab!.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true }));
          planningTab!.click();
        });

        assert.ok(
          container.textContent?.includes('Sign in to generate summary'),
          'guest must see sign-in prompt for AI Spatial Summary',
        );

        // Clicking /sign-in from the inline Compare prompt must preserve return-URL state.from
        await act(async () => {
          bannerSignInLink!.click();
        });
        assert.ok(container.textContent?.includes('Sign In Page'), 'must navigate to /sign-in');
        assert.strictEqual(
          (signInLocationState as { from?: { pathname?: string } } | null)?.from?.pathname,
          '/app/areas/claremont',
          'guest Compare sign-in link must preserve state.from return URL',
        );
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('ComparePage ?areas= URL hydration and per-column retry', () => {
  it('hydrates /app/compare?areas=camps-bay-ext-2,bo-kaap into both columns and recovers on per-column retry', async () => {
    await withDom(
      'http://localhost/app/compare?areas=camps-bay-ext-2,bo-kaap',
      async ({ dom, container, render }) => {
        const { ComparePage } = await import('../ComparePage');
        dom.window.localStorage.removeItem(COMPARE_STORAGE_KEY);

        let failBoKaap = true;
        const mockSuburbFetcher = async (areaId: string) => {
          if (areaId === 'bo-kaap' && failBoKaap) {
            throw new Error('Upstream valuation roll 502');
          }
          return {
            suburb: {
              suburb: areaId === 'camps-bay-ext-2' ? 'CAMPS BAY EXT 2' : 'BO-KAAP',
              medianValueZar: areaId === 'camps-bay-ext-2' ? 14_500_000 : 4_100_000,
              zarPerSqm: areaId === 'camps-bay-ext-2' ? 52_000 : 35_000,
              propertyCount: areaId === 'camps-bay-ext-2' ? 420 : 680,
              valueChangePct: areaId === 'camps-bay-ext-2' ? 11.4 : 9.8,
              provenanceBadge: 'GV2025',
            },
            source: 'City of Cape Town Open Data Portal — GV2025',
          };
        };

        await render(
          React.createElement(
            AuthProvider,
            null,
            React.createElement(
              ConnectionHealthProvider,
              null,
              React.createElement(
                CompareProvider,
                { suburbFetcher: mockSuburbFetcher, autoHydrate: true },
                React.createElement(
                  MemoryRouter,
                  { initialEntries: ['/app/compare?areas=camps-bay-ext-2,bo-kaap'] },
                  React.createElement(
                    Routes,
                    null,
                    React.createElement(Route, {
                      path: '/app/compare',
                      element: React.createElement(ComparePage),
                    }),
                  ),
                ),
              ),
            ),
          ),
        );

        await act(async () => {
          await new Promise((r) => setTimeout(r, 50));
        });

        assert.ok(container.textContent?.includes('CAMPS BAY EXT 2'), 'must render hydrated CAMPS BAY EXT 2 column');
        assert.ok(container.textContent?.includes('LIVE AREA'), 'must render LIVE AREA badge');
        assert.ok(
          container.textContent?.includes('Upstream valuation roll 502'),
          'must render transient error on failed area column',
        );

        const retryBtn = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Retry',
        );
        assert.ok(retryBtn, 'must render per-column Retry button for failed area');

        failBoKaap = false;
        await act(async () => {
          retryBtn!.click();
          await new Promise((r) => setTimeout(r, 50));
        });

        assert.ok(container.textContent?.includes('BO-KAAP'), 'must hydrate BO-KAAP after per-column Retry');
        assert.ok(
          !container.textContent?.includes('Upstream valuation roll 502'),
          'error notice must clear after Retry succeeds',
        );
      },
    );
  });
});

after(async () => {
  if (db) {
    await terminate(db);
  }
});
