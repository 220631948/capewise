/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ComparePage.guest.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying guest-aware rendering of ComparePage on
 *   /app/compare and responsive CompareTray rendering for guests:
 *   - Displays concise guest preview banner with sign-in link preserving
 *     ?erfs=&areas= query parameters in location state.from
 *   - Renders live parcel/suburb columns and deterministic scenario weighting
 *   - Gates AIComparisonSummary and CompareExportDialog behind inline sign-in
 *     prompts with zero authenticated API calls or Firestore project queries
 *   - Verifies CompareTray renders visibly with responsive sidebarOffset classes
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
import { db } from '@/lib/firebase';
import { AuthContext } from '@/contexts/AuthContext';
import { CompareProvider, COMPARE_STORAGE_KEY } from '@/contexts/CompareContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';

const GUEST_AUTH_VALUE = {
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

function makeLiveParcel(id: string, valuation: number, extentM2: number) {
  return {
    id: `wcgp-${id}`,
    erfNumber: id,
    suburb: 'Sea Point',
    municipality: 'City of Cape Town',
    center: { lng: 18.385, lat: -33.918 },
    geometry: { type: 'Point', coordinates: [18.385, -33.918] },
    zoning: 'SR1',
    zoningCategory: 'Single Residential',
    marketValuation: valuation,
    extentM2,
    provenance: {
      sourceId: 'cct-cadastre',
      sourceName: 'City of Cape Town Open Data',
      retrievalTimestamp: '2026-12-30T10:00:00.000Z',
      verificationStatus: 'verified-source-record',
    },
  };
}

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

describe('ComparePage guest preview and CompareTray responsiveness', () => {
  it('renders guest preview banner preserving ?erfs=&areas=, gates AI summary and export dialog, and fires zero auth requests', async () => {
    const originalFetch = globalThis.fetch;
    const requestedUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      await withDom(
        'http://localhost/app/compare?erfs=cct-101,cct-202',
        async ({ dom, container, render }) => {
          dom.window.localStorage.removeItem(COMPARE_STORAGE_KEY);
          const { ComparePage } = await import('../ComparePage');
          let signInLocationState: unknown = null;

          const SignInSpy = () => {
            const loc = useLocation();
            signInLocationState = loc.state;
            return React.createElement('div', { 'data-testid': 'sign-in-page' }, 'Sign In Page');
          };

          const mockFetcher = async (id: string) =>
            id === '101'
              ? makeLiveParcel('101', 3_000_000, 600)
              : makeLiveParcel('202', 5_000_000, 900);

          await render(
            React.createElement(
              AuthContext.Provider,
              { value: GUEST_AUTH_VALUE },
              React.createElement(
                ConnectionHealthProvider,
                null,
                React.createElement(
                  CompareProvider,
                  { fetcher: mockFetcher, autoHydrate: true },
                  React.createElement(
                    MemoryRouter,
                    { initialEntries: ['/app/compare?erfs=cct-101,cct-202'] },
                    React.createElement(
                      Routes,
                      null,
                      React.createElement(Route, {
                        path: '/app/compare',
                        element: React.createElement(ComparePage),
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
            await new Promise((r) => setTimeout(r, 60));
          });

          assert.ok(
            container.textContent?.includes('Guest Preview — Public Parcel & Suburb Comparison'),
            'must render guest preview banner on /app/compare',
          );
          assert.ok(
            container.textContent?.includes('Scenario weighting'),
            'must render deterministic scenario weighting for guests',
          );
          assert.ok(
            container.querySelector('section[aria-label="AI Comparison Summary sign-in prompt"]'),
            'must render inline sign-in prompt in place of AIComparisonSummary for guests',
          );
          assert.ok(
            !container.textContent?.includes('Generate AI Summary'),
            'must not expose AI summary generation button to guests',
          );

          // Clicking Export Dossier as a guest must show inline sign-in prompt instead of opening dialog
          const exportBtn = Array.from(container.querySelectorAll('button')).find((b) =>
            b.textContent?.includes('Export Dossier'),
          );
          assert.ok(exportBtn, 'must render Export Dossier button');
          await act(async () => {
            exportBtn!.click();
          });
          assert.ok(
            container.textContent?.includes('Sign in to export underwriting dossiers'),
            'clicking Export Dossier as guest must show inline sign-in prompt',
          );
          assert.strictEqual(
            dom.window.document.querySelector('[role="dialog"]'),
            null,
            'CompareExportDialog must not open for guests',
          );

          // Zero network calls (no /api/ai/* or authenticated fetches)
          assert.strictEqual(
            requestedUrls.length,
            0,
            `guest compare page must not fire unauthenticated fetches; saw ${JSON.stringify(requestedUrls)}`,
          );

          // Clicking Sign in must preserve pathname + ?erfs= query string in state.from
          const signInLink = Array.from(container.querySelectorAll('a')).find(
            (a) => a.getAttribute('href') === '/sign-in',
          );
          assert.ok(signInLink, 'must render /sign-in link in guest banner');
          await act(async () => {
            signInLink!.click();
          });
          assert.ok(container.textContent?.includes('Sign In Page'), 'must navigate to /sign-in');
          const fromLoc = (signInLocationState as { from?: { pathname?: string; search?: string } } | null)?.from;
          assert.strictEqual(fromLoc?.pathname, '/app/compare');
          assert.ok(
            fromLoc?.search?.includes('erfs=cct-101%2Ccct-202') || fromLoc?.search?.includes('erfs=cct-101,cct-202'),
            `sign-in state.from.search must preserve erfs query param; got ${String(fromLoc?.search)}`,
          );
        },
      );
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('renders CompareTray visibly for guests with responsive sidebarOffset positioning', async () => {
    await withDom('http://localhost/app/parcel/cct-101', async ({ dom, container, render }) => {
      dom.window.localStorage.setItem(
        COMPARE_STORAGE_KEY,
        JSON.stringify({
          schemaVersion: 1,
          items: [
            {
              id: 'cct-101',
              type: 'parcel',
              title: 'ERF 101',
              projectId: null,
            },
          ],
        }),
      );

      const { CompareTray } = await import('@/components/compare/CompareTray');

      await render(
        React.createElement(
          AuthContext.Provider,
          { value: GUEST_AUTH_VALUE },
          React.createElement(
            CompareProvider,
            { autoHydrate: false },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/parcel/cct-101'] },
              React.createElement(CompareTray, { sidebarOffset: 'none' }),
            ),
          ),
        ),
      );

      const tray = container.querySelector('[data-testid="compare-tray"]');
      assert.ok(tray, 'CompareTray must render visibly for guests when compare items exist');
      assert.ok(
        tray!.parentElement?.className.includes('md:left-6'),
        'sidebarOffset="none" must center tray across full viewport without 280px sidebar offset',
      );
    });
  });
});

after(async () => {
  if (db) {
    await terminate(db);
  }
});
