/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ParcelDetailGuest.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying guest-aware rendering of ParcelDetailPage on
 *   /app/parcel/:parcelId: loads public cadastre via getLiveErfRecordById,
 *   computes municipal rates via coctFY2025(), skips authenticated bookmark
 *   and /api/maps/* requests, renders guest preview banner with sign-in and
 *   R199/R450 dossier CTAs preserving state.from, and gates Bookmark/Link.
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added guest gate tests for PbsaStudentWorkbenchTab and
 *     EnergyWheelingSummaryPanel (zero 401 calls, ProgressiveAuthGateCard CTAs,
 *     returnTo tab preservation, interactive local PBSA calculators, and
 *     fail-closed missing-coordinate state).
 *
 * HARNESS: jsdom + React createRoot + MemoryRouter (node:test).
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
import { CompareProvider } from '@/contexts/CompareContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import { coctFY2025 } from '@/services/SpatialComputationService';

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
    'EventTarget',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'Node',
    'NodeFilter',
    'DocumentFragment',
    'Element',
    'HTMLElement',
    'SVGElement',
    'Document',
    'MutationObserver',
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
  const prevResizeObserver = (globalThis as Record<string, unknown>).ResizeObserver;
  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  (globalThis as Record<string, unknown>).ResizeObserver = MockResizeObserver;
  (dom.window as unknown as Record<string, unknown>).ResizeObserver = MockResizeObserver;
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
    (globalThis as Record<string, unknown>).ResizeObserver = prevResizeObserver;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRAF;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCAF;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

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

describe('ParcelDetailPage guest preview', () => {
  it('loads public cadastre & coctFY2025 rates, skips /api/maps/* & bookmarks, and shows R199/R450 guest preview CTAs preserving state.from', async () => {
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

    const mockParcel = {
      id: 'cct-104958',
      erfNumber: '104958',
      allotmentArea: 'CLAREMONT',
      address: '24 Main Road, Claremont',
      zoning: 'Single Residential 1',
      zoningCategory: 'Residential',
      center: { lat: -33.9806, lng: 18.4653 },
      properties: {
        SHAPE_Area: 620,
        OFFICIAL_VALUE: 4_500_000,
      },
      provenance: {
        verificationStatus: 'verified-source-record' as const,
        sourceName: 'City of Cape Town Open Data Portal',
      },
    };

    const expectedRates = coctFY2025(4_500_000, 'Single Residential 1');
    const expectedMonthlyRatesText = `R ${Math.round(expectedRates.monthlyPropertyRatesZar).toLocaleString('en-ZA')}/mo`;

    try {
      await withDom('http://localhost/app/parcel/cct-104958', async ({ dom, container, render }) => {
        const { ParcelDetailPage } = await import('../ParcelDetailPage');
        let signInLocationState: unknown = null;

        const SignInSpy = () => {
          const loc = useLocation();
          signInLocationState = loc.state;
          return React.createElement('div', { 'data-testid': 'sign-in-page' }, 'Sign In Page');
        };

        await render(
          React.createElement(
            AuthContext.Provider,
            { value: GUEST_AUTH_VALUE },
            React.createElement(
              ConnectionHealthProvider,
              null,
              React.createElement(
                CompareProvider,
                { autoHydrate: false },
                React.createElement(
                  MemoryRouter,
                  { initialEntries: ['/app/parcel/cct-104958'] },
                  React.createElement(
                    Routes,
                    null,
                    React.createElement(Route, {
                      path: '/app/parcel/:parcelId',
                      element: React.createElement(ParcelDetailPage, {
                        fetchParcelById: async () => mockParcel as never,
                      }),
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

        assert.ok(container.textContent?.includes('ERF 104958'), 'must display loaded parcel ERF');
        assert.ok(
          container.textContent?.includes(expectedMonthlyRatesText),
          `must display coctFY2025 monthly rates (${expectedMonthlyRatesText})`,
        );
        assert.ok(
          container.textContent?.includes('Guest Preview'),
          'must render Guest Preview banner for signed-out visitors',
        );
        assert.ok(
          container.textContent?.includes('R199 Snapshot Dossier'),
          'must render R199 dossier CTA',
        );
        assert.ok(
          container.textContent?.includes('R450 Feasibility Dossier'),
          'must render R450 dossier CTA',
        );

        assert.ok(
          container.textContent?.includes('Order Dossier'),
          'must render Order Dossier as primary header action for guests',
        );
        assert.ok(
          !container.textContent?.includes('Download Feasibility Dossier'),
          'must not expose ungated Download Feasibility Dossier primary CTA to guests',
        );

        // Must NOT call authenticated endpoints on guest load
        assert.strictEqual(
          requestedUrls.length,
          0,
          `guest parcel load must not fire authenticated fetch calls; saw ${JSON.stringify(requestedUrls)}`,
        );

        // Clicking R199 Snapshot Dossier must open CommercialSnapshotCheckoutModal directly (not /sign-in)
        const r199Btn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('R199 Snapshot Dossier'),
        );
        assert.ok(r199Btn, 'R199 Snapshot Dossier must be a button trigger (not a /sign-in link)');
        await act(async () => {
          r199Btn!.click();
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 80));
        });
        assert.ok(
          !container.textContent?.includes('Sign In Page'),
          'clicking R199 Snapshot Dossier must not navigate to /sign-in',
        );
        const modalText = dom.window.document.body.textContent ?? '';
        assert.ok(
          modalText.includes('104958') && modalText.includes('CLAREMONT'),
          'CommercialSnapshotCheckoutModal must open prefilled with parcel ERF and suburb',
        );

        // Clicking Bookmark Parcel must show inline sign-in prompt instead of opening auth dialog
        const bookmarkBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Bookmark Parcel'),
        );
        assert.ok(bookmarkBtn, 'must render Bookmark Parcel button');
        await act(async () => {
          bookmarkBtn!.click();
        });
        assert.ok(
          container.textContent?.includes('Sign in to bookmark this parcel'),
          'clicking Bookmark Parcel as guest must show inline sign-in prompt',
        );

        // Clicking a Sign in link must preserve return-URL state.from
        const signInLink = Array.from(container.querySelectorAll('a')).find(
          (a) => a.getAttribute('href') === '/sign-in',
        );
        assert.ok(signInLink, 'must render /sign-in link');
        await act(async () => {
          signInLink!.click();
        });
        assert.ok(container.textContent?.includes('Sign In Page'), 'must navigate to /sign-in');
        assert.strictEqual(
          (signInLocationState as { from?: { pathname?: string } } | null)?.from?.pathname,
          '/app/parcel/cct-104958',
          'sign-in link must preserve state.from return URL',
        );
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('renders persistent Order Sealed Dossier CTA alongside Download Feasibility Dossier for signed-in users', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ places: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const mockParcel = {
      id: 'cct-104958',
      erfNumber: '104958',
      allotmentArea: 'CLAREMONT',
      address: '24 Main Road, Claremont',
      zoning: 'Single Residential 1',
      zoningCategory: 'Residential',
      center: { lat: -33.9806, lng: 18.4653 },
      properties: {
        SHAPE_Area: 620,
        OFFICIAL_VALUE: 4_500_000,
      },
      provenance: {
        verificationStatus: 'verified-source-record' as const,
        sourceName: 'City of Cape Town Open Data Portal',
      },
    };

    try {
      await withDom('http://localhost/app/parcel/cct-104958', async ({ container, render }) => {
        const { ParcelDetailPage } = await import('../ParcelDetailPage');
        await render(
          React.createElement(
            AuthContext.Provider,
            {
              value: {
                ...GUEST_AUTH_VALUE,
                user: { uid: 'buyer-1', email: 'buyer@capewise.io' } as never,
              },
            },
            React.createElement(
              ConnectionHealthProvider,
              null,
              React.createElement(
                CompareProvider,
                { autoHydrate: false },
                React.createElement(
                  MemoryRouter,
                  { initialEntries: ['/app/parcel/cct-104958'] },
                  React.createElement(
                    Routes,
                    null,
                    React.createElement(Route, {
                      path: '/app/parcel/:parcelId',
                      element: React.createElement(ParcelDetailPage, {
                        fetchParcelById: async () => mockParcel as never,
                      }),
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
          container.textContent?.includes('Order Sealed Dossier'),
          'signed-in header must include persistent Order Sealed Dossier CTA',
        );
        assert.ok(
          container.textContent?.includes('Download Feasibility Dossier'),
          'signed-in header must preserve Download Feasibility Dossier CTA',
        );
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('gates PbsaStudentWorkbenchTab campus catchment for guests with zero 401 calls, preserves returnTo tab, and keeps local calculators usable', async () => {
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

    const mockParcel = {
      id: 'cct-104958',
      erfNumber: '104958',
      allotmentArea: 'RONDEBOSCH',
      address: '24 Main Road, Rondebosch',
      zoning: 'GR5',
      zoningCategory: 'Residential',
      center: { lat: -33.9577, lng: 18.4612 },
      properties: {
        SHAPE_Area: 850,
        OFFICIAL_VALUE: 12_000_000,
      },
      provenance: {
        verificationStatus: 'verified-source-record' as const,
        sourceName: 'City of Cape Town Open Data Portal',
      },
    };

    try {
      await withDom('http://localhost/app/parcel/cct-104958?tab=pbsa_student', async ({ container, render }) => {
        const { ParcelDetailPage } = await import('../ParcelDetailPage');
        let signInNav: { pathname: string; search: string } | null = null;

        const SignInSpy = () => {
          const loc = useLocation();
          signInNav = { pathname: loc.pathname, search: loc.search };
          return React.createElement('div', { 'data-testid': 'sign-in-page' }, 'Sign In Page');
        };

        await render(
          React.createElement(
            AuthContext.Provider,
            { value: GUEST_AUTH_VALUE },
            React.createElement(
              ConnectionHealthProvider,
              null,
              React.createElement(
                CompareProvider,
                { autoHydrate: false },
                React.createElement(
                  MemoryRouter,
                  { initialEntries: ['/app/parcel/cct-104958?tab=pbsa_student'] },
                  React.createElement(
                    Routes,
                    null,
                    React.createElement(Route, {
                      path: '/app/parcel/:parcelId',
                      element: React.createElement(ParcelDetailPage, {
                        fetchParcelById: async () => mockParcel as never,
                      }),
                    }),
                    React.createElement(Route, {
                      path: '/sign-in',
                      element: React.createElement(SignInSpy),
                    }),
                    React.createElement(Route, {
                      path: '/sign-up',
                      element: React.createElement(SignInSpy),
                    }),
                  ),
                ),
              ),
            ),
          ),
        );

        await act(async () => {
          await new Promise((r) => setTimeout(r, 80));
        });

        assert.strictEqual(
          requestedUrls.length,
          0,
          `PBSA guest tab must fire zero protected fetches; saw ${JSON.stringify(requestedUrls)}`,
        );
        assert.ok(
          !container.textContent?.includes('Pedestrian routing service returned HTTP 401'),
          'PBSA guest view must never display raw HTTP 401 routing warning',
        );

        const gate = container.querySelector('[data-testid="pbsa-catchment-gate"]');
        assert.ok(gate, 'PBSA Campus Catchment must render ProgressiveAuthGateCard for guests');

        // Local DMS 2015 compliance and NSFAS bed-yield calculators stay usable
        assert.ok(
          container.textContent?.includes('DMS 2015 Student Accommodation Compliance'),
          'Local DMS 2015 compliance section must remain rendered for guests',
        );
        assert.ok(
          container.querySelector('#pbsa-beds-rooms'),
          'Local PBSA beds/rooms calculator input must remain interactive for guests',
        );

        const buttons = Array.from(gate.querySelectorAll('button')) as HTMLButtonElement[];
        const signInBtn = buttons.find((b) => /sign in/i.test(b.textContent || ''));
        const signUpBtn = buttons.find((b) => /create (free )?account/i.test(b.textContent || ''));
        assert.ok(signInBtn, 'PBSA gate must render Sign in button');
        assert.ok(signUpBtn, 'PBSA gate must render Create free account button');
        assert.ok(signInBtn.className.includes('min-h-[44px]'), 'Sign in CTA must have >=44px touch target');
        assert.ok(signUpBtn.className.includes('min-h-[44px]'), 'Create free account CTA must have >=44px touch target');

        await act(async () => {
          signInBtn.click();
        });

        assert.ok(signInNav, 'Clicking Sign in must navigate to /sign-in');
        assert.strictEqual(signInNav!.pathname, '/sign-in');
        const params = new URLSearchParams(signInNav!.search);
        assert.strictEqual(
          params.get('returnTo'),
          '/app/parcel/cct-104958?tab=pbsa_student',
          'PBSA Sign in must preserve parcel route and pbsa_student active tab',
        );
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('gates EnergyWheelingSummaryPanel for guests with zero 401 calls and fails closed without fallback coordinates when coordinates are null', async () => {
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

    const mockParcelWithCoords = {
      id: 'cct-104958',
      erfNumber: '104958',
      allotmentArea: 'CLAREMONT',
      address: '24 Main Road, Claremont',
      zoning: 'GI1',
      zoningCategory: 'Industrial',
      center: { lat: -33.9806, lng: 18.4653 },
      properties: { SHAPE_Area: 2500, OFFICIAL_VALUE: 9_000_000 },
      provenance: {
        verificationStatus: 'verified-source-record' as const,
        sourceName: 'City of Cape Town Open Data Portal',
      },
    };

    try {
      await withDom('http://localhost/app/parcel/cct-104958?tab=energy_wheeling', async ({ container, render }) => {
        const { ParcelDetailPage } = await import('../ParcelDetailPage');
        const { EnergyWheelingSummaryPanel } = await import(
          '@/components/infrastructure/EnergyWheelingSummaryPanel'
        );
        let signInNav: { pathname: string; search: string } | null = null;

        const SignInSpy = () => {
          const loc = useLocation();
          signInNav = { pathname: loc.pathname, search: loc.search };
          return React.createElement('div', { 'data-testid': 'sign-in-page' }, 'Sign In Page');
        };

        // 1. Guest on ParcelDetailPage ?tab=energy_wheeling
        await render(
          React.createElement(
            AuthContext.Provider,
            { value: GUEST_AUTH_VALUE },
            React.createElement(
              ConnectionHealthProvider,
              null,
              React.createElement(
                CompareProvider,
                { autoHydrate: false },
                React.createElement(
                  MemoryRouter,
                  { initialEntries: ['/app/parcel/cct-104958?tab=energy_wheeling'] },
                  React.createElement(
                    Routes,
                    null,
                    React.createElement(Route, {
                      path: '/app/parcel/:parcelId',
                      element: React.createElement(ParcelDetailPage, {
                        fetchParcelById: async () => mockParcelWithCoords as never,
                      }),
                    }),
                    React.createElement(Route, {
                      path: '/sign-in',
                      element: React.createElement(SignInSpy),
                    }),
                    React.createElement(Route, {
                      path: '/sign-up',
                      element: React.createElement(SignInSpy),
                    }),
                  ),
                ),
              ),
            ),
          ),
        );

        await act(async () => {
          await new Promise((r) => setTimeout(r, 80));
        });

        assert.strictEqual(
          requestedUrls.length,
          0,
          `Energy Wheeling guest tab must fire zero protected fetches; saw ${JSON.stringify(requestedUrls)}`,
        );

        const gate = container.querySelector('[data-testid="energy-wheeling-gate"]');
        assert.ok(gate, 'EnergyWheelingSummaryPanel must render ProgressiveAuthGateCard for guests');

        const buttons = Array.from(gate.querySelectorAll('button')) as HTMLButtonElement[];
        const signInBtn = buttons.find((b) => /sign in/i.test(b.textContent || ''));
        const signUpBtn = buttons.find((b) => /create (free )?account/i.test(b.textContent || ''));
        assert.ok(signInBtn && signUpBtn, 'Energy Wheeling gate must render Sign in and Create free account buttons');
        assert.ok(signInBtn.className.includes('min-h-[44px]'));
        assert.ok(signUpBtn.className.includes('min-h-[44px]'));

        await act(async () => {
          signInBtn.click();
        });

        assert.ok(signInNav, 'Clicking Sign in must navigate to /sign-in');
        assert.strictEqual(signInNav!.pathname, '/sign-in');
        const params = new URLSearchParams(signInNav!.search);
        assert.strictEqual(
          params.get('returnTo'),
          '/app/parcel/cct-104958?tab=energy_wheeling',
          'Energy Wheeling Sign in must preserve parcel route and energy_wheeling active tab',
        );

        // 2. Signed-in user with null coordinates (ParcelDetailPage null coords / SolarPage) fails closed
        const authedUser = {
          uid: 'user-wheeling',
          getIdToken: async () => 'valid-token',
        } as unknown as NonNullable<React.ComponentProps<typeof AuthContext.Provider>['value']>['user'];

        await render(
          React.createElement(
            AuthContext.Provider,
            { value: { ...GUEST_AUTH_VALUE, user: authedUser, role: 'standard_user' } },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/app/solar'] },
              React.createElement(EnergyWheelingSummaryPanel, {
                coordinates: null,
                isAuthenticated: true,
              }),
            ),
          ),
        );

        await act(async () => {
          await new Promise((r) => setTimeout(r, 40));
        });

        const missingCoordsEl = container.querySelector('[data-testid="energy-wheeling-missing-coords"]');
        assert.ok(missingCoordsEl, 'Missing coordinates must render explicit fail-closed state');
        const workbenchLink = missingCoordsEl.querySelector('a[href="/app/energy-wheeling"]');
        assert.ok(workbenchLink, 'Missing-coordinate state must link to /app/energy-wheeling');
        assert.strictEqual(
          requestedUrls.length,
          0,
          'Missing coordinates must never substitute default coordinates or fire screening requests',
        );
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

after(async () => {
  if (db) {
    await terminate(db);
  }
});
