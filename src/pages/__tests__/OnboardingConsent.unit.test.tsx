/**
 * ============================================================
 * FILE: src/pages/__tests__/OnboardingConsent.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying that SignUpPage, RegisterTenantPage, and JoinPage
 *   render /terms and /privacy links and block account provisioning,
 *   tenant registration, or invite redemption until explicit consent is
 *   accepted.
 *
 * RESPONSIBILITIES:
 *   - Verify SignUpPage renders /terms and /privacy links and blocks email
 *     sign-up submission until #signup-terms-accept is checked.
 *   - Verify RegisterTenantPage renders /terms and /privacy links, blocks
 *     workspace creation until #register-tenant-terms-accept is checked,
 *     and sends consent metadata to POST /api/register-tenant once checked.
 *   - Verify JoinPage renders /terms and /privacy links, gates automatic
 *     invite redemption behind explicit consent acceptance when user
 *     acceptance is not recorded, and sends consent metadata to
 *     POST /api/invite/validate once accepted.
 *
 * ARCHITECTURE ROLE:
 *   DOM unit test suite (node:test + JSDOM via tsx --test).
 *
 * KEY ELEMENTS:
 *   - withRouteDom harness with mock AuthContext.Provider
 *   - SignUpPage, RegisterTenantPage, JoinPage
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-router
 *   - @/contexts/AuthContext, @/pages/SignUpPage, @/pages/RegisterTenantPage, @/pages/JoinPage
 *
 * DATA FLOW:
 *   Input: Rendered onboarding page routes in JSDOM with mocked AuthContext and fetch
 *   Output: TAP assertions on legal links, disabled/blocked states, and consent payloads
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added onboarding consent unit tests for SignUpPage,
 *     RegisterTenantPage, and JoinPage.
 *
 * AI AGENT NOTES:
 *   - Pure offline JSDOM tests; no live Firebase or network calls.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { AuthContext } from '@/contexts/AuthContext';
import { SignUpPage } from '@/pages/SignUpPage';
import { RegisterTenantPage } from '@/pages/RegisterTenantPage';
import { JoinPage } from '@/pages/JoinPage';

type AuthContextValue = NonNullable<React.ContextType<typeof AuthContext>>;

function buildMockAuthValue(overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  return {
    user: null,
    claims: null,
    loading: false,
    isAuthReady: true,
    signInWithEmail: async () => {},
    signUpWithEmail: async () => {},
    signInWithGoogle: async () => {},
    logout: async () => {},
    getGoogleAccessToken: async () => null,
    refreshCustomClaims: async () => null,
    provisionPersonalWorkspace: async () => null,
    hasPermission: () => false,
    isSuperAdmin: () => false,
    logPermissionDeniedError: () => {},
    ...overrides,
  } as AuthContextValue;
}

async function withRouteDom(
  initialEntry: string,
  routePath: string,
  element: React.ReactElement,
  authValue: AuthContextValue,
  fetchImpl: typeof fetch,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${initialEntry}`,
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const prevElement = (globalThis as Record<string, unknown>).Element;
  const prevNode = (globalThis as Record<string, unknown>).Node;
  const prevFetch = globalThis.fetch;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = fetchImpl;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [initialEntry] },
          React.createElement(
            AuthContext.Provider,
            { value: authValue },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, { path: routePath, element })
            )
          )
        )
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

function setInputValue(dom: JSDOM, input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

describe('Onboarding consent gates', () => {
  it('SignUpPage renders /terms and /privacy links and blocks submit until #signup-terms-accept is checked', async () => {
    const signUpCalls: unknown[] = [];
    const authValue = buildMockAuthValue({
      signUpWithEmail: async (...args: unknown[]) => {
        signUpCalls.push(args);
      },
    });
    const mockFetch: typeof fetch = async () => new Response('{}', { status: 200 });

    await withRouteDom(
      '/sign-up',
      '/sign-up',
      React.createElement(SignUpPage),
      authValue,
      mockFetch,
      async ({ dom, container }) => {
        const termsLink = container.querySelector('a[href="/terms"]');
        const privacyLink = container.querySelector('a[href="/privacy"]');
        const checkbox = container.querySelector('#signup-terms-accept') as HTMLInputElement | null;
        const form = container.querySelector('form') as HTMLFormElement | null;
        const emailInput = container.querySelector('input[type="email"]') as HTMLInputElement | null;
        const passwordInput = container.querySelector('input[type="password"]') as HTMLInputElement | null;

        assert.ok(termsLink, 'SignUpPage must link to /terms');
        assert.ok(privacyLink, 'SignUpPage must link to /privacy');
        assert.ok(checkbox, 'SignUpPage must render #signup-terms-accept checkbox');
        assert.equal(checkbox.checked, false, 'Consent checkbox must be unchecked by default');
        assert.ok(form && emailInput && passwordInput);

        await act(async () => {
          setInputValue(dom, emailInput, 'newuser@capewise.co.za');
          setInputValue(dom, passwordInput, 'StrongPass123!');
        });

        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        });

        assert.equal(signUpCalls.length, 0, 'Unchecked consent must block account provisioning');
        assert.match(
          container.textContent || '',
          /accept the Terms of Use and Privacy Policy/i,
          'Blocking submission must show a clear consent validation message'
        );
      }
    );
  });

  it('RegisterTenantPage renders /terms and /privacy links, blocks submit until accepted, and sends consent metadata', async () => {
    const postCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const authValue = buildMockAuthValue({
      user: {
        uid: 'uid-reg-1',
        email: 'founder@capewise.co.za',
        getIdToken: async () => 'mock-id-token',
      } as unknown as AuthContextValue['user'],
    });
    const mockFetch: typeof fetch = async (input, init) => {
      postCalls.push({
        url: String(input),
        body: init?.body ? JSON.parse(String(init.body)) : {},
      });
      return new Response(
        JSON.stringify({ success: true, tenantId: 'tenant-new-1' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    await withRouteDom(
      '/register-tenant',
      '/register-tenant',
      React.createElement(RegisterTenantPage),
      authValue,
      mockFetch,
      async ({ dom, container }) => {
        const termsLink = container.querySelector('a[href="/terms"]');
        const privacyLink = container.querySelector('a[href="/privacy"]');
        const checkbox = container.querySelector('#register-tenant-terms-accept') as HTMLInputElement | null;
        const nameInput = container.querySelector('#tenantName') as HTMLInputElement | null;
        const submitBtn = container.querySelector('button[type="submit"]') as HTMLButtonElement | null;
        const form = container.querySelector('form') as HTMLFormElement | null;

        assert.ok(termsLink, 'RegisterTenantPage must link to /terms');
        assert.ok(privacyLink, 'RegisterTenantPage must link to /privacy');
        assert.ok(checkbox, 'RegisterTenantPage must render #register-tenant-terms-accept checkbox');
        assert.equal(checkbox.checked, false);
        assert.ok(nameInput && submitBtn && form);

        await act(async () => {
          setInputValue(dom, nameInput, 'Table Mountain Surveyors');
        });
        assert.equal(submitBtn.disabled, true, 'Submit button must remain disabled until terms are accepted');

        await act(async () => {
          checkbox.click();
        });
        assert.equal(submitBtn.disabled, false, 'Submit button must enable once terms are accepted');

        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
          await Promise.resolve();
        });

        assert.equal(postCalls.length, 1);
        assert.equal(postCalls[0].url, '/api/register-tenant');
        assert.equal(postCalls[0].body.termsAccepted, true);
        assert.equal(typeof postCalls[0].body.policyVersion, 'string');
        assert.equal(typeof postCalls[0].body.privacyPolicyVersion, 'string');
        assert.equal(postCalls[0].body.marketingOptIn, false);
      }
    );
  });

  it('JoinPage renders /terms and /privacy links, gates auto-redemption when acceptance is missing, and sends consent on confirm', async () => {
    const redeemCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const authValue = buildMockAuthValue({
      user: {
        uid: 'uid-join-1',
        email: 'invitee@capewise.co.za',
        emailVerified: true,
        getIdToken: async () => 'mock-id-token',
      } as unknown as AuthContextValue['user'],
      claims: null,
    });
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/api/invite/preview')) {
        return new Response(
          JSON.stringify({
            valid: true,
            status: 'valid',
            tenantName: 'Atlantic Planning Studio',
            role: 'standard_user',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/invite/validate')) {
        redeemCalls.push({
          url,
          body: init?.body ? JSON.parse(String(init.body)) : {},
        });
        return new Response(
          JSON.stringify({
            success: true,
            tenantId: 'tenant-atlantic-1',
            role: 'standard_user',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200 });
    };

    await withRouteDom(
      '/join?invite=INVITE-TEST-123',
      '/join',
      React.createElement(JoinPage, {
        checkUserConsentOverride: async () => false,
      }),
      authValue,
      mockFetch,
      async ({ container }) => {
        // Wait for preview + user consent check to settle
        await act(async () => {
          await new Promise((r) => setTimeout(r, 30));
        });

        assert.equal(
          redeemCalls.length,
          0,
          'JoinPage must NOT auto-redeem invite when user doc lacks recorded policy acceptance'
        );
        assert.ok(container.querySelector('a[href="/terms"]'), 'JoinPage must link to /terms');
        assert.ok(container.querySelector('a[href="/privacy"]'), 'JoinPage must link to /privacy');

        const checkbox = container.querySelector('#join-terms-accept') as HTMLInputElement | null;
        assert.ok(checkbox, 'JoinPage must render #join-terms-accept checkbox');
        assert.equal(checkbox.checked, false);

        const acceptBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          /accept invitation/i.test(b.textContent || '')
        ) as HTMLButtonElement | undefined;
        assert.ok(acceptBtn, 'Accept invitation button must render');
        assert.equal(acceptBtn.disabled, true, 'Accept button must stay disabled until consent is checked');

        await act(async () => {
          checkbox.click();
        });
        assert.equal(acceptBtn.disabled, false, 'Accept button must enable once consent is checked');

        await act(async () => {
          acceptBtn.click();
          await Promise.resolve();
          await Promise.resolve();
        });

        assert.equal(redeemCalls.length, 1);
        assert.equal(redeemCalls[0].body.termsAccepted, true);
        assert.equal(typeof redeemCalls[0].body.policyVersion, 'string');
        assert.equal(typeof redeemCalls[0].body.privacyPolicyVersion, 'string');
        assert.equal(redeemCalls[0].body.marketingOptIn, false);
      }
    );
  });
});
