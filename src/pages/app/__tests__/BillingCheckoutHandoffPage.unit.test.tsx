/**
 * ============================================================
 * FILE: src/pages/app/__tests__/BillingCheckoutHandoffPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for BillingCheckoutHandoffPage verifying:
 *   - 15% SA VAT breakdown, seat limit, and export quota rendering
 *   - Explicit PayFast checkout launch via POST /api/billing/create-checkout-session
 *     and clearing of sessionStorage plan intent
 *   - Active paid plan switching via POST /api/billing/subscription/change-plan
 *   - Consistent PSP_NOT_CONFIGURED error handling
 *   - Already-active tier state clearing stored intent
 *   - Skip-to-map action clearing stored intent and navigating to /app/map
 *   - Non-admin permission notice without active checkout button
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import {
  BillingCheckoutHandoffPage,
  type BillingCheckoutHandoffPageProps,
} from '@/pages/app/BillingCheckoutHandoffPage';
import { listPublicPlans } from '@/services/billing/planCatalog';
import { PLAN_INTENT_STORAGE_KEY, savePendingPlanIntent } from '@/utils/planIntent';

const LocationProbe: React.FC = () => {
  const loc = useLocation();
  return React.createElement(
    'div',
    { 'data-testid': 'location-probe' },
    `${loc.pathname}${loc.search}`,
  );
};

async function withCheckoutDom(
  options: {
    initialEntry: string;
    props: BillingCheckoutHandoffPageProps;
    fetchImpl: typeof fetch;
    seedPlanIntent?: 'pro' | 'team' | 'enterprise';
  },
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${options.initialEntry}`,
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevElement = globalThis.Element;
  const prevNode = globalThis.Node;
  const prevFetch = globalThis.fetch;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = options.fetchImpl;

  if (options.seedPlanIntent) {
    savePendingPlanIntent(options.seedPlanIntent, { storage: dom.window.sessionStorage });
  }

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [options.initialEntry] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/app/billing/checkout',
              element: React.createElement(BillingCheckoutHandoffPage, options.props),
            }),
            React.createElement(Route, {
              path: '*',
              element: React.createElement(LocationProbe),
            }),
          ),
        ),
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
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

const ADMIN_AUTH = {
  user: { uid: 'admin-1', email: 'admin@firm.co.za' },
  role: 'tenant_admin',
  hasPermission: (perm: string) => perm === 'manage_billing',
};

const STANDARD_AUTH = {
  user: { uid: 'user-2', email: 'analyst@firm.co.za' },
  role: 'standard_user',
  hasPermission: () => false,
};

function makeFreeSubscriptionResponse(pspConfigured = true): Response {
  return new Response(
    JSON.stringify({
      subscription: {
        tenantId: 'tenant-1',
        planId: 'free',
        status: 'active',
        currentPeriodStart: null,
        currentPeriodEnd: null,
        exportQuota: 5,
        exportsUsed: 0,
        maxUsers: 2,
        monthlyPriceZar: 0,
        cancelAtPeriodEnd: false,
      },
      seatUsage: { currentUsers: 1, maxUsers: 2 },
      plans: listPublicPlans(),
      pspConfigured,
    }),
    { status: 200 },
  );
}

describe('BillingCheckoutHandoffPage', () => {
  it('renders plan summary, quotas, 15% SA VAT breakdown, and launches PayFast checkout only on explicit click', async () => {
    const postCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    let redirectedUrl = '';

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/api/billing/subscription') && (!init?.method || init.method === 'GET')) {
        return makeFreeSubscriptionResponse(true);
      }
      if (url.includes('/api/billing/create-checkout-session') && init?.method === 'POST') {
        postCalls.push({ url, body: JSON.parse(String(init.body || '{}')) });
        return new Response(
          JSON.stringify({ checkoutUrl: 'https://sandbox.payfast.co.za/eng/process?m_payment_id=1' }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    };

    await withCheckoutDom(
      {
        initialEntry: '/app/billing/checkout?plan=team',
        seedPlanIntent: 'team',
        props: {
          authOverride: ADMIN_AUTH,
          getIdTokenOverride: async () => 'mock-token',
          redirectToCheckoutOverride: (url) => {
            redirectedUrl = url;
          },
        },
        fetchImpl: mockFetch,
      },
      async ({ dom, container }) => {
        const text = container.textContent ?? '';
        assert.ok(text.includes('Confirm your Team plan'), 'should show chosen Team plan heading');
        assert.ok(
          container.querySelector('[data-testid="checkout-seat-quota"]')?.textContent?.includes('15'),
          'should show Team seat limit (15)',
        );
        assert.ok(
          container.querySelector('[data-testid="checkout-export-quota"]')?.textContent?.includes('200'),
          'should show Team export quota (200)',
        );

        // 15% SA VAT breakdown for R660: subtotal R573.91, VAT R86.09, total R660.00
        const subtotalText = container.querySelector('[data-testid="vat-subtotal"]')?.textContent ?? '';
        const vatText = container.querySelector('[data-testid="vat-amount"]')?.textContent ?? '';
        const totalText = container.querySelector('[data-testid="vat-total"]')?.textContent ?? '';
        assert.match(subtotalText, /573[.,]91/);
        assert.match(vatText, /86[.,]09/);
        assert.match(totalText, /660[.,]00/);

        // Must NOT auto-redirect before user clicks
        assert.strictEqual(postCalls.length, 0, 'must never auto-launch PayFast checkout');
        assert.strictEqual(redirectedUrl, '');

        const btn = container.querySelector(
          '[data-testid="launch-payfast-checkout-btn"]',
        ) as HTMLButtonElement | null;
        assert.ok(btn && !btn.disabled, 'PayFast checkout button must be enabled');

        await act(async () => {
          btn.click();
          await Promise.resolve();
          await Promise.resolve();
        });

        assert.strictEqual(postCalls.length, 1);
        assert.strictEqual(postCalls[0].body.planId, 'team');
        assert.strictEqual(
          redirectedUrl,
          'https://sandbox.payfast.co.za/eng/process?m_payment_id=1',
        );
        assert.strictEqual(
          dom.window.sessionStorage.getItem(PLAN_INTENT_STORAGE_KEY),
          null,
          'launching checkout must clear stored plan intent',
        );
      },
    );
  });

  it('handles PSP_NOT_CONFIGURED errors consistently with BillingPlansTab', async () => {
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/api/billing/subscription')) {
        return makeFreeSubscriptionResponse(true);
      }
      if (url.includes('/api/billing/create-checkout-session') && init?.method === 'POST') {
        return new Response(
          JSON.stringify({ code: 'PSP_NOT_CONFIGURED', error: 'PSP missing' }),
          { status: 503 },
        );
      }
      return new Response('{}', { status: 404 });
    };

    await withCheckoutDom(
      {
        initialEntry: '/app/billing/checkout?plan=pro',
        seedPlanIntent: 'pro',
        props: {
          authOverride: ADMIN_AUTH,
          getIdTokenOverride: async () => 'mock-token',
        },
        fetchImpl: mockFetch,
      },
      async ({ container }) => {
        const btn = container.querySelector(
          '[data-testid="launch-payfast-checkout-btn"]',
        ) as HTMLButtonElement;
        await act(async () => {
          btn.click();
          await Promise.resolve();
          await Promise.resolve();
        });

        const alert = container.querySelector('[data-testid="checkout-error-alert"]');
        assert.ok(alert, 'error alert must render on PSP_NOT_CONFIGURED');
        assert.match(
          alert.textContent ?? '',
          /PayFast merchant credentials are not configured on this server yet/,
        );
      },
    );
  });

  it('calls /api/billing/subscription/change-plan for active paid subscribers', async () => {
    let changePlanCalled = false;
    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/api/billing/subscription/change-plan') && init?.method === 'POST') {
        changePlanCalled = true;
        return new Response(
          JSON.stringify({
            mode: 'in_place',
            direction: 'upgrade',
            message: 'Upgraded to Team plan.',
            subscription: {
              tenantId: 'tenant-1',
              planId: 'team',
              status: 'active',
              currentPeriodStart: '2026-12-01T00:00:00.000Z',
              currentPeriodEnd: '2027-01-01T00:00:00.000Z',
              exportQuota: 200,
              exportsUsed: 5,
              maxUsers: 15,
              monthlyPriceZar: 660,
              cancelAtPeriodEnd: false,
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes('/api/billing/subscription')) {
        return new Response(
          JSON.stringify({
            subscription: {
              tenantId: 'tenant-1',
              planId: 'pro',
              status: 'active',
              currentPeriodStart: '2026-12-01T00:00:00.000Z',
              currentPeriodEnd: '2027-01-01T00:00:00.000Z',
              exportQuota: 50,
              exportsUsed: 5,
              maxUsers: 5,
              monthlyPriceZar: 299,
              cancelAtPeriodEnd: false,
            },
            seatUsage: { currentUsers: 2, maxUsers: 5 },
            plans: listPublicPlans(),
            pspConfigured: true,
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    };

    await withCheckoutDom(
      {
        initialEntry: '/app/billing/checkout?plan=team',
        seedPlanIntent: 'team',
        props: {
          authOverride: ADMIN_AUTH,
          getIdTokenOverride: async () => 'mock-token',
        },
        fetchImpl: mockFetch,
      },
      async ({ dom, container }) => {
        const btn = container.querySelector(
          '[data-testid="launch-payfast-checkout-btn"]',
        ) as HTMLButtonElement;
        await act(async () => {
          btn.click();
          await Promise.resolve();
          await Promise.resolve();
        });

        assert.strictEqual(changePlanCalled, true);
        assert.ok(
          container.querySelector('[data-testid="checkout-already-active"]'),
          'completed in-place plan change should show active confirmation state',
        );
        assert.strictEqual(dom.window.sessionStorage.getItem(PLAN_INTENT_STORAGE_KEY), null);
      },
    );
  });

  it('clears stored intent and shows status notice when requested tier is already active', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          subscription: {
            tenantId: 'tenant-1',
            planId: 'team',
            status: 'active',
            currentPeriodStart: '2026-12-01T00:00:00.000Z',
            currentPeriodEnd: '2027-01-01T00:00:00.000Z',
            exportQuota: 200,
            exportsUsed: 5,
            maxUsers: 15,
            monthlyPriceZar: 660,
            cancelAtPeriodEnd: false,
          },
          seatUsage: { currentUsers: 3, maxUsers: 15 },
          plans: listPublicPlans(),
          pspConfigured: true,
        }),
        { status: 200 },
      );

    await withCheckoutDom(
      {
        initialEntry: '/app/billing/checkout?plan=team',
        seedPlanIntent: 'team',
        props: {
          authOverride: ADMIN_AUTH,
          getIdTokenOverride: async () => 'mock-token',
        },
        fetchImpl: mockFetch,
      },
      async ({ dom, container }) => {
        assert.ok(container.querySelector('[data-testid="checkout-already-active"]'));
        assert.strictEqual(
          container.querySelector('[data-testid="launch-payfast-checkout-btn"]'),
          null,
          'already-active tier must not render an active PayFast checkout button',
        );
        assert.strictEqual(
          dom.window.sessionStorage.getItem(PLAN_INTENT_STORAGE_KEY),
          null,
          'already-active tier must clear stored plan intent',
        );
      },
    );
  });

  it('clears stored intent and navigates to /app/map when user skips checkout', async () => {
    const mockFetch: typeof fetch = async () => makeFreeSubscriptionResponse(true);

    await withCheckoutDom(
      {
        initialEntry: '/app/billing/checkout?plan=pro',
        seedPlanIntent: 'pro',
        props: {
          authOverride: ADMIN_AUTH,
          getIdTokenOverride: async () => 'mock-token',
        },
        fetchImpl: mockFetch,
      },
      async ({ dom, container }) => {
        const skipBtn = container.querySelector(
          '[data-testid="skip-to-map-btn"]',
        ) as HTMLButtonElement | null;
        assert.ok(skipBtn, 'skip-to-map button must render');

        await act(async () => {
          skipBtn.click();
        });

        assert.strictEqual(dom.window.sessionStorage.getItem(PLAN_INTENT_STORAGE_KEY), null);
        assert.strictEqual(
          container.querySelector('[data-testid="location-probe"]')?.textContent,
          '/app/map',
        );
      },
    );
  });

  it('shows permission notice and clears intent for non-admin users without active checkout button', async () => {
    const mockFetch: typeof fetch = async () => {
      throw new Error('fetch should not be needed for non-admin permission notice');
    };

    await withCheckoutDom(
      {
        initialEntry: '/app/billing/checkout?plan=team',
        seedPlanIntent: 'team',
        props: {
          authOverride: STANDARD_AUTH,
          getIdTokenOverride: async () => 'mock-token',
        },
        fetchImpl: mockFetch,
      },
      async ({ dom, container }) => {
        assert.ok(container.querySelector('[data-testid="checkout-permission-denied"]'));
        assert.strictEqual(
          container.querySelector('[data-testid="launch-payfast-checkout-btn"]'),
          null,
          'non-admin must never see an active checkout button',
        );
        assert.strictEqual(
          dom.window.sessionStorage.getItem(PLAN_INTENT_STORAGE_KEY),
          null,
          'non-admin visit must clear stored plan intent',
        );
      },
    );
  });
});
