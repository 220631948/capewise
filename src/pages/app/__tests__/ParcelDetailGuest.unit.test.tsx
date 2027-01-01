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
    'EventTarget',
    'Event',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'Node',
    'NodeFilter',
    'DocumentFragment',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLFormElement',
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

        // Guests must NOT see ungated workspace PDF export controls
        assert.strictEqual(
          container.textContent?.includes('Download Feasibility Dossier'),
          false,
          'guests must not see ungated Download Feasibility Dossier button',
        );
        assert.strictEqual(
          container.textContent?.includes('Print Parcel Report'),
          false,
          'guests must not see ungated Print Parcel Report action',
        );
        assert.ok(
          container.textContent?.includes('Order Dossier'),
          'guests must see paid Order Dossier control in the header',
        );

        // Must NOT call authenticated endpoints on guest load
        assert.strictEqual(
          requestedUrls.length,
          0,
          `guest parcel load must not fire authenticated fetch calls; saw ${JSON.stringify(requestedUrls)}`,
        );

        // Clicking R199 Snapshot Dossier in the guest banner must open CommercialSnapshotCheckoutModal directly (not /sign-in)
        const r199Btn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('R199 Snapshot Dossier'),
        );
        assert.ok(r199Btn, 'R199 Snapshot Dossier CTA must be a button trigger');
        await act(async () => {
          r199Btn!.click();
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 80));
        });
        assert.strictEqual(
          container.textContent?.includes('Sign In Page'),
          false,
          'clicking R199 Snapshot Dossier must not navigate to /sign-in',
        );
        const modalAfterR199 = document.body.querySelector('[role="dialog"]');
        assert.ok(modalAfterR199, 'CommercialSnapshotCheckoutModal dialog must open on R199 click');
        assert.ok(
          modalAfterR199.textContent?.includes('104958'),
          'checkout modal must prefill ERF 104958',
        );
        assert.ok(
          modalAfterR199.textContent?.includes('CLAREMONT'),
          'checkout modal must prefill suburb CLAREMONT',
        );
        const r199SelectedTier = modalAfterR199.querySelector('[data-testid="checkout-selected-tier-price"]');
        assert.ok(
          r199SelectedTier?.textContent?.includes('R199'),
          `R199 button must select TIER_1_FACTUAL checkout tier; got: ${r199SelectedTier?.textContent}`,
        );

        // Close modal before testing R450
        const closeR199Btn = modalAfterR199.querySelector('button[aria-label="Close checkout modal"]') as HTMLButtonElement | null;
        assert.ok(closeR199Btn, 'checkout modal must have a Close checkout modal button');
        await act(async () => {
          closeR199Btn!.click();
        });

        // Clicking R450 Feasibility Dossier in the guest banner must open CommercialSnapshotCheckoutModal with TIER_2_FEASIBILITY
        const r450Btn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('R450 Feasibility Dossier'),
        );
        assert.ok(r450Btn, 'R450 Feasibility Dossier CTA must be a button trigger');
        await act(async () => {
          r450Btn!.click();
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 80));
        });
        const modalAfterR450 = document.body.querySelector('[role="dialog"]');
        assert.ok(modalAfterR450, 'CommercialSnapshotCheckoutModal dialog must open on R450 click');
        const r450SelectedTier = modalAfterR450.querySelector('[data-testid="checkout-selected-tier-price"]');
        assert.ok(
          r450SelectedTier?.textContent?.includes('R450'),
          `R450 button must select TIER_2_FEASIBILITY checkout tier; got: ${r450SelectedTier?.textContent}`,
        );

        const closeR450Btn = modalAfterR450.querySelector('button[aria-label="Close checkout modal"]') as HTMLButtonElement | null;
        await act(async () => {
          closeR450Btn?.click();
        });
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

        // Clicking the dedicated Sign in link must preserve return-URL state.from
        const signInLink = Array.from(container.querySelectorAll('a')).find(
          (a) => a.getAttribute('href') === '/sign-in' && a.textContent?.trim() === 'Sign in',
        );
        assert.ok(signInLink, 'must render dedicated Sign in link');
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

  it('shows persistent Order Dossier header CTA for signed-in users with prefilled email alongside workspace PDF export', async () => {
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

    const SIGNED_IN_AUTH_VALUE = {
      ...GUEST_AUTH_VALUE,
      user: {
        uid: 'buyer-uid-1',
        email: 'buyer@capewise.co.za',
      } as never,
      role: 'standard_user' as const,
    };

    try {
      await withDom('http://localhost/app/parcel/cct-104958', async ({ dom, container, render }) => {
        const { ParcelDetailPage } = await import('../ParcelDetailPage');

        await render(
          React.createElement(
            AuthContext.Provider,
            { value: SIGNED_IN_AUTH_VALUE },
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
          await new Promise((r) => setTimeout(r, 60));
        });

        assert.strictEqual(
          container.textContent?.includes('Guest Preview'),
          false,
          'guest banner must unmount for signed-in users',
        );
        assert.ok(
          container.textContent?.includes('Download Feasibility Dossier'),
          'signed-in users must retain authenticated workspace PDF export button',
        );

        const orderBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Order Dossier'),
        );
        assert.ok(orderBtn, 'signed-in header must show persistent Order Dossier button');

        await act(async () => {
          orderBtn!.click();
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 80));
        });

        const dialog = document.body.querySelector('[role="dialog"]');
        assert.ok(dialog, 'clicking Order Dossier as signed-in user must open CommercialSnapshotCheckoutModal');
        const emailInput = dialog.querySelector('input[type="email"]') as HTMLInputElement | null;
        assert.ok(emailInput, 'checkout modal must render buyer email input');
        assert.strictEqual(
          emailInput.value,
          'buyer@capewise.co.za',
          'checkout modal must prefill signed-in user email',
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
