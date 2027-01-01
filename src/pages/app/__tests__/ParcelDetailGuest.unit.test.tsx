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

        // Clicking R199 Snapshot Dossier opens CommercialSnapshotCheckoutModal with TIER_1_FACTUAL and pre-filled metadata (not /sign-in)
        await act(async () => {
          r199Btn!.click();
          await new Promise((r) => setTimeout(r, 80));
        });
        assert.strictEqual(
          container.textContent?.includes('Sign In Page'),
          false,
          'clicking R199 Snapshot Dossier must not navigate to /sign-in',
        );
        const modalAfterR199 = dom.window.document.body.querySelector('[role="dialog"]');
        assert.ok(modalAfterR199, 'clicking R199 Snapshot Dossier must open CommercialSnapshotCheckoutModal');
        assert.ok(
          modalAfterR199!.textContent?.includes('104958') && modalAfterR199!.textContent?.includes('CLAREMONT'),
          'checkout modal must pre-fill ERF 104958 and CLAREMONT',
        );
        const r199SelectedTier = modalAfterR199!.querySelector('[data-testid="checkout-selected-tier-price"]');
        assert.ok(
          r199SelectedTier?.textContent?.includes('R199'),
          `R199 CTA must select TIER_1_FACTUAL (R199) in checkout modal; got: ${r199SelectedTier?.textContent}`,
        );

        // Close modal
        const closeR199Btn = modalAfterR199!.querySelector('button[aria-label="Close checkout modal"]') as HTMLButtonElement | null;
        assert.ok(closeR199Btn, 'checkout modal must have a Close checkout modal button');
        await act(async () => {
          closeR199Btn!.click();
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
        const modalAfterR450 = dom.window.document.body.querySelector('[role="dialog"]');
        assert.ok(modalAfterR450, 'clicking R450 Feasibility Dossier must open CommercialSnapshotCheckoutModal');
        assert.ok(
          modalAfterR450!.textContent?.includes('104958') && modalAfterR450!.textContent?.includes('CLAREMONT'),
          'R450 checkout modal must pre-fill ERF 104958 and CLAREMONT',
        );
        const r450SelectedTier = modalAfterR450!.querySelector('[data-testid="checkout-selected-tier-price"]');
        assert.ok(
          r450SelectedTier?.textContent?.includes('R450'),
          `R450 CTA must select TIER_2_FEASIBILITY (R450) in checkout modal; got: ${r450SelectedTier?.textContent}`,
        );

        const closeR450Btn = modalAfterR450!.querySelector('button[aria-label="Close checkout modal"]') as HTMLButtonElement | null;
        assert.ok(closeR450Btn, 'R450 checkout modal must have a Close checkout modal button');
        await act(async () => {
          closeR450Btn!.click();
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

  it('shows persistent Order Dossier header CTA for signed-in users with prefilled email alongside workspace PDF export and lets signed-in users toggle Compare normally', async () => {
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

        const dialog = dom.window.document.body.querySelector('[role="dialog"]');
        assert.ok(dialog, 'clicking Order Dossier as signed-in user must open CommercialSnapshotCheckoutModal');
        const emailInput = dialog!.querySelector('input[type="email"]') as HTMLInputElement | null;
        assert.ok(emailInput, 'checkout modal must render buyer email input');
        assert.strictEqual(
          emailInput!.value,
          'buyer@capewise.co.za',
          'checkout modal must prefill signed-in user email',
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
