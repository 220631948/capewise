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

        // R199 and R450 CTAs must be buttons (not /sign-in links) and open CommercialSnapshotCheckoutModal
        const r199Btn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('R199 Snapshot Dossier'),
        );
        const r450Btn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('R450 Feasibility Dossier'),
        );
        assert.ok(r199Btn, 'R199 Snapshot Dossier must be rendered as a button');
        assert.ok(r450Btn, 'R450 Feasibility Dossier must be rendered as a button');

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
        const r199Dialog = dom.window.document.querySelector('[role="dialog"]');
        assert.ok(r199Dialog, 'clicking R199 Snapshot Dossier must open checkout dialog');
        assert.ok(
          r199Dialog!.textContent?.includes('104958'),
          'checkout dialog must pre-fill parcel ERF number',
        );
        assert.ok(
          r199Dialog!.textContent?.includes('CLAREMONT'),
          'checkout dialog must pre-fill parcel suburb',
        );

        // Close dialog and verify R450 Feasibility Dossier opens checkout modal as well
        const closeR199Btn = (
          Array.from(r199Dialog!.querySelectorAll('button')) as HTMLButtonElement[]
        ).find(
          (b) =>
            Boolean(b.getAttribute('aria-label')?.toLowerCase().includes('close')) ||
            Boolean(b.textContent?.includes('Cancel')),
        );
        assert.ok(closeR199Btn, 'checkout dialog must have a close button');
        await act(async () => {
          closeR199Btn!.click();
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 40));
        });

        await act(async () => {
          r450Btn!.click();
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 80));
        });
        const r450Dialog = dom.window.document.querySelector('[role="dialog"]');
        assert.ok(r450Dialog, 'clicking R450 Feasibility Dossier must open checkout dialog');
        assert.ok(
          r450Dialog!.textContent?.includes('R450'),
          'R450 checkout dialog must reflect Tier 2 R450 feasibility option',
        );
        const closeR450Btn = (
          Array.from(r450Dialog!.querySelectorAll('button')) as HTMLButtonElement[]
        ).find(
          (b) =>
            Boolean(b.getAttribute('aria-label')?.toLowerCase().includes('close')) ||
            Boolean(b.textContent?.includes('Cancel')),
        );
        if (closeR450Btn) {
          await act(async () => {
            closeR450Btn.click();
          });
        }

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

  it('renders persistent Order Sealed Dossier CTA alongside Download Feasibility Dossier and pre-fills signed-in user email', async () => {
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
      await withDom('http://localhost/app/parcel/cct-104958', async ({ dom, container, render }) => {
        const { ParcelDetailPage } = await import('../ParcelDetailPage');
        await render(
          React.createElement(
            AuthContext.Provider,
            {
              value: {
                ...GUEST_AUTH_VALUE,
                user: { uid: 'buyer-1', email: 'buyer@capewise.io' } as never,
                role: 'standard_user',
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
          await new Promise((r) => setTimeout(r, 60));
        });

        const orderBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Order Sealed Dossier'),
        );
        assert.ok(
          orderBtn,
          'signed-in header must include persistent Order Sealed Dossier CTA',
        );
        assert.ok(
          container.textContent?.includes('Download Feasibility Dossier'),
          'signed-in header must preserve Download Feasibility Dossier CTA',
        );

        await act(async () => {
          orderBtn!.click();
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 80));
        });

        const dialog = dom.window.document.querySelector('[role="dialog"]');
        assert.ok(dialog, 'clicking Order Sealed Dossier must open checkout dialog');
        const emailInput = dialog!.querySelector('input[type="email"]') as HTMLInputElement | null;
        assert.ok(emailInput, 'checkout dialog must render buyer email input');
        assert.strictEqual(
          emailInput!.value,
          'buyer@capewise.io',
          'checkout dialog must pre-fill signed-in user email',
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
