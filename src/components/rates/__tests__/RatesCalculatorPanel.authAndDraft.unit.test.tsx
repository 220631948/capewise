/**
 * ============================================================
 * FILE: src/components/rates/__tests__/RatesCalculatorPanel.authAndDraft.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying RatesCalculatorPanel draft hydration from
 *   capewise:rates-calculator:draft, auth-gated editorial snapshot saving,
 *   unauthenticated sign-up + dossier checkout actions, and PublicLayout
 *   return-state handoff on desktop and mobile auth links.
 *
 * RESPONSIBILITIES:
 *   - Verify draft hydration on mount when ?val= and ?cat= are absent
 *   - Verify URL query params (?val=, ?cat=) override any stored draft
 *   - Verify signed-in editorial users save snapshots and see confirmation
 *   - Verify unauthenticated editorial visitors see sign-up link + dossier checkout CTA
 *   - Verify PublicLayout passes state={{ from: location }} on desktop and mobile auth links
 *
 * ARCHITECTURE ROLE:
 *   Component regression suite run via tsx --test with JSDOM.
 *
 * KEY ELEMENTS:
 *   - RatesCalculatorPanel, RATES_CALCULATOR_DRAFT_KEY
 *   - PublicLayout, AuthContext
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-router
 *   - @/components/rates/RatesCalculatorPanel
 *   - @/layouts/PublicLayout
 *   - @/contexts/AuthContext
 *
 * DATA FLOW:
 *   Input: simulated JSDOM sessionStorage/localStorage, MemoryRouter routes, AuthContext values
 *   Output: DOM assertions on hydrated inputs, save notices, CTAs, and router state
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created unit tests for draft hydration, editorial save auth checks,
 *     and PublicLayout return-path handoff.
 *
 * AI AGENT NOTES:
 *   - Keep AuthContext stub free of undefined-valued Firestore payloads or JWT literals.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';

function buildAuthStub(user: { uid: string; email: string } | null) {
  return {
    user,
    claims: user ? { role: 'standard_user', tenantId: 'tenant-1' } : null,
    loading: false,
    isProvisioningWorkspace: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => null,
    signUpWithEmail: async () => null,
    signInWithEmail: async () => {},
    provisionPersonalWorkspace: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => true,
    role: user ? 'standard_user' : null,
    refreshCustomClaims: async () => null,
    logPermissionDeniedError: () => {},
  };
}

async function withDom(url: string, run: (dom: JSDOM, container: HTMLElement) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url });
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  const prevNavigator = g.navigator;
  const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

  g.window = dom.window;
  g.document = dom.window.document;
  Object.defineProperty(g, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  try {
    await run(dom, container);
  } finally {
    g.window = prevWindow;
    g.document = prevDocument;
    Object.defineProperty(g, 'navigator', {
      value: prevNavigator,
      configurable: true,
      writable: true,
    });
    g.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('RatesCalculatorPanel Draft Hydration, Editorial Auth & PublicLayout Return State', () => {
  it('hydrates inputs from capewise:rates-calculator:draft when URL val/cat params are absent', async () => {
    await withDom('http://localhost/rates', async (dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const { RatesCalculatorPanel, RATES_CALCULATOR_DRAFT_KEY } = await import(
        '@/components/rates/RatesCalculatorPanel'
      );

      dom.window.sessionStorage.setItem(
        RATES_CALCULATOR_DRAFT_KEY,
        JSON.stringify({
          marketValueZar: 4_250_000,
          category: 'commercial',
          meterSizeMm: 40,
          includeFixedUtilities: false,
        }),
      );

      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/rates'] },
              React.createElement(RatesCalculatorPanel, { variant: 'editorial' }),
            ),
          );
        });

        const valuationInput = container.querySelector('#rates-valuation-input') as HTMLInputElement;
        const meterSelect = container.querySelector('#rates-meter-select') as HTMLSelectElement;
        const commercialRadio = Array.from(container.querySelectorAll('[role="radio"]')).find((el) =>
          (el.textContent || '').includes('Commercial'),
        );
        const utilitiesCheckbox = container.querySelector('input[type="checkbox"]') as HTMLInputElement;

        assert.strictEqual(valuationInput.value, '4250000');
        assert.strictEqual(meterSelect.value, '40');
        assert.strictEqual(commercialRadio?.getAttribute('aria-checked'), 'true');
        assert.strictEqual(utilitiesCheckbox.checked, false);
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('prefers URL query params (?val=&cat=) over capewise:rates-calculator:draft on mount', async () => {
    await withDom('http://localhost/rates?val=6000000&cat=residential', async (dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const { RatesCalculatorPage } = await import('@/pages/RatesCalculatorPage');
      const { RATES_CALCULATOR_DRAFT_KEY } = await import(
        '@/components/rates/RatesCalculatorPanel'
      );

      dom.window.sessionStorage.setItem(
        RATES_CALCULATOR_DRAFT_KEY,
        JSON.stringify({
          marketValueZar: 4_250_000,
          category: 'commercial',
          meterSizeMm: 40,
          includeFixedUtilities: false,
        }),
      );

      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/rates?val=6000000&cat=residential'] },
              React.createElement(RatesCalculatorPage),
            ),
          );
        });

        const valuationInput = container.querySelector('#rates-valuation-input') as HTMLInputElement;
        const residentialRadio = Array.from(container.querySelectorAll('[role="radio"]')).find((el) =>
          (el.textContent || '').includes('Residential'),
        );

        assert.strictEqual(valuationInput.value, '6000000');
        assert.strictEqual(residentialRadio?.getAttribute('aria-checked'), 'true');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('allows signed-in visitors on /rates (editorial) to save snapshots with saved confirmation notice', async () => {
    await withDom('http://localhost/rates', async (_dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const { RatesCalculatorPanel } = await import('@/components/rates/RatesCalculatorPanel');
      const { AuthContext } = await import('@/contexts/AuthContext');

      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            React.createElement(
              AuthContext.Provider,
              { value: buildAuthStub({ uid: 'user-signed-in', email: 'analyst@example.com' }) as never },
              React.createElement(
                MemoryRouter,
                { initialEntries: ['/rates'] },
                React.createElement(RatesCalculatorPanel, { variant: 'editorial' }),
              ),
            ),
          );
        });

        const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          (b.textContent || '').includes('Save Estimate Snapshot'),
        ) as HTMLButtonElement | undefined;
        assert.ok(saveBtn, 'Save Estimate Snapshot button must render');

        await act(async () => {
          saveBtn.click();
        });

        assert.ok(
          container.textContent?.includes("Snapshot saved to this browser's local workspace storage."),
          'Signed-in editorial user must see saved confirmation notice',
        );
        assert.ok(
          !container.textContent?.includes('Sign Up to Save Snapshot'),
          'Signed-in editorial user must not see unauthorized sign-up prompt',
        );
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('shows sign-up link with return state, dossier checkout button, and preserves draft for unauthenticated /rates save', async () => {
    await withDom('http://localhost/rates', async (dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const { RatesCalculatorPanel, RATES_CALCULATOR_DRAFT_KEY } = await import(
        '@/components/rates/RatesCalculatorPanel'
      );
      const { AuthContext } = await import('@/contexts/AuthContext');

      let capturedSignUpState: unknown = null;
      const SignUpProbe = () => {
        const loc = useLocation();
        capturedSignUpState = loc.state;
        return React.createElement('div', { 'data-testid': 'signup-probe' }, 'SignUp');
      };

      const root = createRoot(container);
      try {
        await act(async () => {
          root.render(
            React.createElement(
              AuthContext.Provider,
              { value: buildAuthStub(null) as never },
              React.createElement(
                MemoryRouter,
                { initialEntries: ['/rates'] },
                React.createElement(
                  Routes,
                  null,
                  React.createElement(Route, {
                    path: '/rates',
                    element: React.createElement(RatesCalculatorPanel, { variant: 'editorial' }),
                  }),
                  React.createElement(Route, {
                    path: '/sign-up',
                    element: React.createElement(SignUpProbe),
                  }),
                ),
              ),
            ),
          );
        });

        const input = container.querySelector('#rates-valuation-input') as HTMLInputElement;
        const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
        await act(async () => {
          setter?.call(input, '3750000');
          input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        });

        const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          (b.textContent || '').includes('Save Estimate Snapshot'),
        ) as HTMLButtonElement | undefined;
        assert.ok(saveBtn);

        await act(async () => {
          saveBtn.click();
        });

        // Draft must be preserved immediately in sessionStorage
        const storedRaw = dom.window.sessionStorage.getItem(RATES_CALCULATOR_DRAFT_KEY);
        assert.ok(storedRaw, 'Draft must be persisted on unauthenticated save click');
        const stored = JSON.parse(storedRaw);
        assert.strictEqual(stored.marketValueZar, 3_750_000);

        const dossierBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          (b.textContent || '').includes('Order Parcel Dossier'),
        ) as HTMLButtonElement | undefined;
        assert.ok(dossierBtn, 'Dossier checkout action button must render when unauthenticated');
        assert.ok(
          dossierBtn.className.includes('min-h-[44px]'),
          'Dossier checkout button must satisfy 44px minimum target size',
        );

        const signUpLink = Array.from(container.querySelectorAll('a')).find((a) =>
          (a.textContent || '').includes('Sign Up to Save Snapshot'),
        ) as HTMLAnchorElement | undefined;
        assert.ok(signUpLink, 'Sign-up link must render when unauthenticated');
        assert.ok(
          signUpLink.className.includes('min-h-[44px]'),
          'Sign-up link must satisfy 44px minimum target size',
        );

        await act(async () => {
          signUpLink.click();
        });

        assert.deepStrictEqual(
          (capturedSignUpState as { from?: { pathname?: string } })?.from?.pathname,
          '/rates',
        );
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('PublicLayout passes state={{ from: location }} on desktop and mobile auth links', async () => {
    await withDom('http://localhost/rates', async (_dom, container) => {
      const { createRoot } = await import('react-dom/client');
      const { PublicLayout } = await import('@/layouts/PublicLayout');
      const { AuthContext } = await import('@/contexts/AuthContext');
      const { MotionPreferenceProvider } = await import('@/contexts/MotionPreferenceContext');

      let capturedAuthState: unknown = null;
      const AuthProbe = () => {
        const loc = useLocation();
        capturedAuthState = loc.state;
        return React.createElement('div', null, loc.pathname);
      };

      const renderAtRates = (root: ReturnType<typeof createRoot>) =>
        act(async () => {
          root.render(
            React.createElement(
              AuthContext.Provider,
              { value: buildAuthStub(null) as never },
              React.createElement(
                MotionPreferenceProvider,
                null,
                React.createElement(
                  MemoryRouter,
                  { initialEntries: ['/rates'] },
                  React.createElement(
                    Routes,
                    null,
                    React.createElement(
                      Route,
                      { element: React.createElement(PublicLayout) },
                      React.createElement(Route, {
                        path: '/rates',
                        element: React.createElement('div', null, 'Rates'),
                      }),
                      React.createElement(Route, {
                        path: '/sign-in',
                        element: React.createElement(AuthProbe),
                      }),
                      React.createElement(Route, {
                        path: '/sign-up',
                        element: React.createElement(AuthProbe),
                      }),
                    ),
                  ),
                ),
              ),
            ),
          );
        });

      const root = createRoot(container);
      try {
        // Test desktop Get Started (/sign-up)
        await renderAtRates(root);
        const getStartedLink = Array.from(container.querySelectorAll('a')).find(
          (a) => a.getAttribute('href') === '/sign-up',
        ) as HTMLAnchorElement | undefined;
        assert.ok(getStartedLink, 'Desktop Get Started link must render');
        await act(async () => {
          getStartedLink.click();
        });
        assert.strictEqual(
          (capturedAuthState as { from?: { pathname?: string } })?.from?.pathname,
          '/rates',
        );

        // Test mobile Sign In link
        capturedAuthState = null;
        await renderAtRates(root);
        const menuToggle = container.querySelector(
          'button[aria-controls="public-mobile-nav"]',
        ) as HTMLButtonElement | null;
        assert.ok(menuToggle, 'Mobile menu toggle must render');
        await act(async () => {
          menuToggle.click();
        });
        const mobileNav = container.querySelector('#public-mobile-nav');
        const mobileSignIn = mobileNav?.querySelector('a[href="/sign-in"]') as HTMLAnchorElement | null;
        assert.ok(mobileSignIn, 'Mobile Sign In link must render');
        await act(async () => {
          mobileSignIn.click();
        });
        assert.strictEqual(
          (capturedAuthState as { from?: { pathname?: string } })?.from?.pathname,
          '/rates',
        );
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });
});
