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
import type { User } from 'firebase/auth';
import { AuthContext } from '@/contexts/AuthContext';
import { CompareProvider, COMPARE_STORAGE_KEY, useCompareState } from '@/contexts/CompareContext';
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

const AUTHENTICATED_AUTH_VALUE = {
  ...GUEST_AUTH_VALUE,
  user: { uid: 'test-uid', email: 'buyer@capewise.co.za' } as User,
  claims: { tenantId: 'tenant-1', role: 'standard_user' },
  hasPermission: () => true,
  role: 'standard_user',
};

const MOCK_PARCEL = {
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

describe('ParcelDetailPage guest preview & commercial dossier checkout', () => {
  it('opens CommercialSnapshotCheckoutModal for R199/R450 guest CTAs, gates guest Compare behind inline sign-in prompt, and skips authenticated fetches', async () => {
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

    const expectedRates = coctFY2025(4_500_000, 'Single Residential 1');
    const expectedMonthlyRatesText = `R ${Math.round(expectedRates.monthlyPropertyRatesZar).toLocaleString('en-ZA')}/mo`;

    try {
      await withDom('http://localhost/app/parcel/cct-104958', async ({ dom, container, render }) => {
        dom.window.localStorage.removeItem(COMPARE_STORAGE_KEY);
        const { ParcelDetailPage } = await import('../ParcelDetailPage');
        let signInLocationState: unknown = null;
        let compareApi: ReturnType<typeof useCompareState> | null = null;

        const CompareSpy = () => {
          compareApi = useCompareState();
          return null;
        };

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
                React.createElement(CompareSpy),
                React.createElement(
                  MemoryRouter,
                  { initialEntries: ['/app/parcel/cct-104958'] },
                  React.createElement(
                    Routes,
                    null,
                    React.createElement(Route, {
                      path: '/app/parcel/:parcelId',
                      element: React.createElement(ParcelDetailPage, {
                        fetchParcelById: async () => MOCK_PARCEL as never,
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

        // R199 and R450 CTAs must be buttons (not /sign-in links)
        const r199Btn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('R199 Snapshot Dossier'),
        );
        const r450Btn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('R450 Feasibility Dossier'),
        );
        assert.ok(r199Btn, 'R199 Snapshot Dossier must render as a button');
        assert.ok(r450Btn, 'R450 Feasibility Dossier must render as a button');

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

        // Clicking R199 Snapshot Dossier opens CommercialSnapshotCheckoutModal with TIER_1_FACTUAL and pre-filled metadata (not /sign-in)
        await act(async () => {
          r199Btn!.click();
          await new Promise((r) => setTimeout(r, 80));
        });
        assert.ok(
          !container.textContent?.includes('Sign In Page'),
          'clicking R199 Snapshot Dossier must not navigate to /sign-in',
        );
        let dialog = dom.window.document.body.querySelector('[role="dialog"]');
        assert.ok(dialog, 'clicking R199 Snapshot Dossier must open CommercialSnapshotCheckoutModal');
        assert.ok(
          dialog!.textContent?.includes('104958') && dialog!.textContent?.includes('CLAREMONT'),
          'checkout modal must pre-fill ERF 104958 and CLAREMONT',
        );
        assert.ok(
          dialog!.textContent?.includes('R199'),
          'R199 CTA must select TIER_1_FACTUAL (R199) in checkout modal',
        );

        // Close modal
        const closeBtn1 = (Array.from(dialog!.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          b.getAttribute('aria-label')?.toLowerCase().includes('close'),
        );
        assert.ok(closeBtn1, 'checkout modal must have a close button');
        await act(async () => {
          closeBtn1!.click();
          await new Promise((r) => setTimeout(r, 30));
        });
        assert.strictEqual(
          dom.window.document.body.querySelector('[role="dialog"]'),
          null,
          'closing modal must dismiss checkout dialog',
        );

        // Clicking R450 Feasibility Dossier opens CommercialSnapshotCheckoutModal with TIER_2_FEASIBILITY
        await act(async () => {
          r450Btn!.click();
          await new Promise((r) => setTimeout(r, 80));
        });
        dialog = dom.window.document.body.querySelector('[role="dialog"]');
        assert.ok(dialog, 'clicking R450 Feasibility Dossier must open CommercialSnapshotCheckoutModal');
        assert.ok(
          dialog!.textContent?.includes('104958') && dialog!.textContent?.includes('CLAREMONT'),
          'R450 checkout modal must pre-fill ERF 104958 and CLAREMONT',
        );
        assert.ok(
          dialog!.textContent?.includes('R450'),
          'R450 CTA must select TIER_2_FEASIBILITY (R450) in checkout modal',
        );

        const closeBtn2 = (Array.from(dialog!.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          b.getAttribute('aria-label')?.toLowerCase().includes('close'),
        );
        await act(async () => {
          closeBtn2!.click();
          await new Promise((r) => setTimeout(r, 30));
        });

        // Clicking Compare as a guest must NOT mutate compare state and must render inline guestAuthPrompt banner
        const compareBtn = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Compare',
        );
        assert.ok(compareBtn, 'must render Compare button');
        await act(async () => {
          compareBtn!.click();
        });
        assert.strictEqual(
          compareApi!.compareItems.length,
          0,
          'clicking Compare as a guest must not call addToCompare or populate CompareTray',
        );
        const statusBanner = Array.from(container.querySelectorAll('[role="status"]')).find((el) =>
          el.textContent?.includes('Sign in to compare parcels'),
        );
        assert.ok(statusBanner, 'clicking Compare as a guest must render inline guestAuthPrompt banner');

        // Clicking Sign in link in the inline guestAuthPrompt banner must preserve return-URL state.from
        const bannerSignInLink = Array.from(statusBanner!.querySelectorAll('a')).find(
          (a) => a.getAttribute('href') === '/sign-in',
        );
        assert.ok(bannerSignInLink, 'inline guestAuthPrompt banner must render /sign-in link');
        await act(async () => {
          bannerSignInLink!.click();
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

  it('renders persistent Order Sealed Dossier CTA alongside Download Feasibility Dossier, pre-fills buyer email, and lets signed-in users toggle Compare normally', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ places: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      await withDom('http://localhost/app/parcel/cct-104958', async ({ dom, container, render }) => {
        dom.window.localStorage.removeItem(COMPARE_STORAGE_KEY);
        const { ParcelDetailPage } = await import('../ParcelDetailPage');
        let compareApi: ReturnType<typeof useCompareState> | null = null;

        const CompareSpy = () => {
          compareApi = useCompareState();
          return null;
        };

        await render(
          React.createElement(
            AuthContext.Provider,
            { value: AUTHENTICATED_AUTH_VALUE },
            React.createElement(
              ConnectionHealthProvider,
              null,
              React.createElement(
                CompareProvider,
                { autoHydrate: false },
                React.createElement(CompareSpy),
                React.createElement(
                  MemoryRouter,
                  { initialEntries: ['/app/parcel/cct-104958'] },
                  React.createElement(
                    Routes,
                    null,
                    React.createElement(Route, {
                      path: '/app/parcel/:parcelId',
                      element: React.createElement(ParcelDetailPage, {
                        fetchParcelById: async () => MOCK_PARCEL as never,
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
          container.textContent?.includes('Download Feasibility Dossier'),
          'signed-in header must preserve Download Feasibility Dossier CTA',
        );

        // Signed-in user sees persistent Order Sealed Dossier header action and opens checkout with pre-filled email
        const sealedDossierBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Order Sealed Dossier'),
        );
        assert.ok(sealedDossierBtn, 'signed-in header must include persistent Order Sealed Dossier CTA');

        await act(async () => {
          sealedDossierBtn!.click();
          await new Promise((r) => setTimeout(r, 80));
        });

        const dialog = dom.window.document.body.querySelector('[role="dialog"]');
        assert.ok(dialog, 'clicking Order Sealed Dossier must open CommercialSnapshotCheckoutModal');
        const emailInput = dialog!.querySelector('input[type="email"]') as HTMLInputElement | null;
        assert.ok(emailInput, 'checkout modal must render buyer email input');
        assert.strictEqual(
          emailInput!.value,
          'buyer@capewise.co.za',
          'checkout modal must pre-fill signed-in account email',
        );

        // Close modal
        const closeBtn = (Array.from(dialog!.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          b.getAttribute('aria-label')?.toLowerCase().includes('close'),
        );
        await act(async () => {
          closeBtn!.click();
          await new Promise((r) => setTimeout(r, 30));
        });

        // Signed-in user can still toggle Compare normally
        const compareBtn = Array.from(container.querySelectorAll('button')).find(
          (b) => b.textContent?.trim() === 'Compare',
        );
        assert.ok(compareBtn, 'signed-in user must see Compare button');
        await act(async () => {
          compareBtn!.click();
        });
        assert.strictEqual(compareApi!.compareItems.length, 1, 'authenticated Compare click must add parcel');
        assert.strictEqual(compareApi!.compareItems[0].id, 'cct-104958');

        const removeCompareBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Remove from Compare'),
        );
        assert.ok(removeCompareBtn, 'button label must update to Remove from Compare');
        await act(async () => {
          removeCompareBtn!.click();
        });
        assert.strictEqual(compareApi!.compareItems.length, 0, 'second Compare click must remove parcel');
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
