/**
 * ============================================================
 * FILE: src/components/rates/__tests__/RatesCalculatorPanel.handoff.unit.test.tsx
 * PURPOSE:
 *   Unit tests for /rates draft fallback hydration, URL parameter validation,
 *   signed-in editorial snapshot saves, and unauthenticated visitor sign-up
 *   (?returnTo=) and dossier checkout CTAs.
 *
 * RESPONSIBILITIES:
 *   - Verify capewise:rates-calculator:draft hydrates when URL params are absent
 *   - Verify malformed URL params in RatesCalculatorPage fall back to defaults
 *   - Verify signed-in users on /rates save snapshots without unauthorized notice
 *   - Verify unauthenticated visitors see sign-up link with encoded ?returnTo= and dossier CTA
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import type { User } from 'firebase/auth';
import { AuthContext } from '@/contexts/AuthContext';

describe('RatesCalculatorPanel URL handoff, draft fallback, and auth-aware actions', () => {
  it('hydrates from capewise:rates-calculator:draft when URL params are absent and falls back safely on malformed params', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/rates',
    });

    const g = globalThis as Record<string, unknown>;
    const prev = {
      window: g.window,
      document: g.document,
      sessionStorage: g.sessionStorage,
      localStorage: g.localStorage,
      IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    };

    g.window = dom.window;
    g.document = dom.window.document;
    g.sessionStorage = dom.window.sessionStorage;
    g.localStorage = dom.window.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const { RatesCalculatorPage } = await import('@/pages/RatesCalculatorPage');
    const { RATES_DRAFT_STORAGE_KEY } = await import('@/components/rates/RatesCalculatorPanel');

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      // Seed sessionStorage draft
      dom.window.sessionStorage.setItem(
        RATES_DRAFT_STORAGE_KEY,
        JSON.stringify({
          marketValueZar: 4_200_000,
          category: 'commercial',
          meterSizeMm: 40,
          includeFixedUtilities: false,
        })
      );

      // 1. Absent URL params -> hydrate from draft
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/rates'] },
            React.createElement(RatesCalculatorPage)
          )
        );
      });

      const valInput = container.querySelector('#rates-valuation-input') as HTMLInputElement;
      const meterSelect = container.querySelector('#rates-meter-select') as HTMLSelectElement;
      const commercialRadio = (Array.from(container.querySelectorAll('[role="radio"]')) as HTMLElement[]).find((el) =>
        el.textContent?.includes('Commercial')
      );

      assert.equal(valInput.value, '4200000', 'Must hydrate valuation from sessionStorage draft');
      assert.equal(meterSelect.value, '40', 'Must hydrate meter size from sessionStorage draft');
      assert.equal(
        commercialRadio?.getAttribute('aria-checked'),
        'true',
        'Must hydrate category from sessionStorage draft'
      );

      // Unauthenticated visitor sees Sign up to save with encoded ?returnTo= and Order Feasibility Dossier button
      const signUpLink = (Array.from(container.querySelectorAll('a')) as HTMLAnchorElement[]).find((a) =>
        a.textContent?.includes('Sign up to save')
      );
      assert.ok(signUpLink, 'Unauthenticated visitor must see Sign up to save link');
      assert.equal(
        signUpLink.getAttribute('href'),
        `/sign-up?returnTo=${encodeURIComponent('/rates?val=4200000&cat=commercial')}`
      );

      const dossierBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        b.textContent?.includes('Order Feasibility Dossier')
      );
      assert.ok(dossierBtn, 'Unauthenticated visitor must see dossier checkout button');

      // 2. Malformed URL params -> fall back safely to defaults (2_500_000 / residential)
      await act(async () => {
        root.unmount();
      });
      const root2 = createRoot(container);
      try {
        await act(async () => {
          root2.render(
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/rates?val=not-a-number&cat=bogus'] },
              React.createElement(RatesCalculatorPage)
            )
          );
        });

        const fallbackInput = container.querySelector('#rates-valuation-input') as HTMLInputElement;
        const residentialRadio = (Array.from(container.querySelectorAll('[role="radio"]')) as HTMLElement[]).find((el) =>
          el.textContent?.includes('Residential')
        );
        assert.equal(fallbackInput.value, '2500000', 'Malformed ?val= must fall back to default 2500000');
        assert.equal(
          residentialRadio?.getAttribute('aria-checked'),
          'true',
          'Malformed ?cat= must fall back to default residential'
        );
      } finally {
        await act(async () => {
          root2.unmount();
        });
      }
    } finally {
      g.window = prev.window;
      g.document = prev.document;
      g.sessionStorage = prev.sessionStorage;
      g.localStorage = prev.localStorage;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    }
  });

  it('allows signed-in users on /rates (editorial) to save snapshots directly without unauthorized notice', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/rates',
    });

    const g = globalThis as Record<string, unknown>;
    const prev = {
      window: g.window,
      document: g.document,
      sessionStorage: g.sessionStorage,
      localStorage: g.localStorage,
      IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    };

    g.window = dom.window;
    g.document = dom.window.document;
    g.sessionStorage = dom.window.sessionStorage;
    g.localStorage = dom.window.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const { RatesCalculatorPanel } = await import('@/components/rates/RatesCalculatorPanel');

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    const authValue = {
      user: { uid: 'signed-in-user-1', email: 'member@capewise.test' } as unknown as User,
      claims: { tenantId: 'tenant-a', role: 'standard_user' },
      loading: false,
      isProvisioningWorkspace: false,
      isAuthReady: true,
      googleAccessToken: null,
      signInWithGoogle: async () => null,
      signUpWithEmail: async () => {},
      signInWithEmail: async () => {},
      provisionPersonalWorkspace: async () => {},
      logout: async () => {},
      isSuperAdmin: () => false,
      hasPermission: () => true,
      role: 'standard_user',
      refreshCustomClaims: async () => {},
      logPermissionDeniedError: () => {},
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            AuthContext.Provider,
            { value: authValue as unknown as React.ContextType<typeof AuthContext> },
            React.createElement(
              MemoryRouter,
              { initialEntries: ['/rates?val=3500000&cat=residential'] },
              React.createElement(RatesCalculatorPanel, {
                variant: 'editorial',
                initialValuationZar: 3_500_000,
                initialCategory: 'residential',
              })
            )
          )
        );
      });

      const saveBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        b.textContent?.includes('Save Estimate Snapshot')
      );
      assert.ok(saveBtn, 'Save Estimate Snapshot button must render');

      await act(async () => {
        saveBtn.click();
      });

      assert.ok(
        container.textContent?.includes("Snapshot saved to this browser's local workspace storage."),
        'Signed-in user on /rates must save snapshot cleanly'
      );
      assert.ok(
        !container.textContent?.includes('Sign in to open an authenticated workspace session'),
        'Signed-in user must not see unauthorized save notice'
      );
      assert.ok(
        !container.textContent?.includes('Sign up to save'),
        'Signed-in user should not see unauthenticated Sign up to save CTA'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      g.window = prev.window;
      g.document = prev.document;
      g.sessionStorage = prev.sessionStorage;
      g.localStorage = prev.localStorage;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    }
  });
});
