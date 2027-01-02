/**
 * ============================================================
 * FILE: src/components/settings/__tests__/BillingPlansTab.unit.test.tsx
 * PURPOSE:
 *   Unit tests for BillingPlansTab covering upgrade vs downgrade labels,
 *   seat-limit downgrade protection, confirmation dialog details,
 *   Cancel/Resume Auto-Renewal controls, and read-only non-admin mode.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { auth } from '@/lib/firebase';
import type { BillingPlansTabProps } from '@/components/settings/BillingPlansTab';
import { listPublicPlans } from '@/services/billing/planCatalog';

async function withBillingTabDom(
  props: BillingPlansTabProps,
  fetchImpl: typeof fetch,
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    rerender: (nextProps: BillingPlansTabProps) => Promise<void>;
  }) => Promise<void>,
  setupWindow?: (dom: JSDOM) => void
): Promise<void> {
  await auth.authStateReady();
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/settings?tab=billing',
  });
  setupWindow?.(dom);

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevElement = globalThis.Element;
  const prevNode = globalThis.Node;
  const prevEvent = globalThis.Event;
  const prevEventTarget = globalThis.EventTarget;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevMouseEvent = globalThis.MouseEvent;
  const prevKeyboardEvent = globalThis.KeyboardEvent;
  const prevMutationObserver = globalThis.MutationObserver;
  const prevResizeObserver = (globalThis as Record<string, unknown>).ResizeObserver;
  const prevFetch = globalThis.fetch;
  const prevUser = auth.currentUser;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  const prevGetComputedStyle = (globalThis as Record<string, unknown>).getComputedStyle;
  const prevRaf = (globalThis as Record<string, unknown>).requestAnimationFrame;
  const prevCaf = (globalThis as Record<string, unknown>).cancelAnimationFrame;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).EventTarget = dom.window.EventTarget;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
  (globalThis as Record<string, unknown>).KeyboardEvent = dom.window.KeyboardEvent;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as Record<string, unknown>).requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  (globalThis as Record<string, unknown>).cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = fetchImpl;
  (auth as any).currentUser = {
    uid: 'user-1',
    email: 'admin@firm.co.za',
    getIdToken: async () => 'mock-id-token',
  };

  const { createRoot } = await import('react-dom/client');
  const { BillingPlansTab } = await import('@/components/settings/BillingPlansTab');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(React.createElement(BillingPlansTab, props));
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const rerender = async (nextProps: BillingPlansTabProps) => {
      await act(async () => {
        root.render(React.createElement(BillingPlansTab, nextProps));
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
    };

    await fn({ dom, container, rerender });
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    (auth as any).currentUser = prevUser;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).EventTarget = prevEventTarget;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).MouseEvent = prevMouseEvent;
    (globalThis as Record<string, unknown>).KeyboardEvent = prevKeyboardEvent;
    (globalThis as Record<string, unknown>).MutationObserver = prevMutationObserver;
    (globalThis as Record<string, unknown>).ResizeObserver = prevResizeObserver;
    (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRaf;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCaf;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('BillingPlansTab UI states', () => {
  it('labels lower-priced plans as Downgrade and higher-priced plans as Upgrade, and blocks downgrade when seats exceed limit', async () => {
    const fetchCalls: string[] = [];
    const mockFetch: typeof fetch = async (input: any) => {
      const url = String(input);
      fetchCalls.push(url);
      if (url.includes('/api/billing/subscription')) {
        return new Response(
          JSON.stringify({
            subscription: {
              tenantId: 'tenant-1',
              planId: 'team',
              status: 'active',
              currentPeriodStart: '2026-12-01T00:00:00.000Z',
              currentPeriodEnd: '2027-01-01T00:00:00.000Z',
              exportQuota: 200,
              exportsUsed: 25,
              maxUsers: 15,
              monthlyPriceZar: 660,
              cancelAtPeriodEnd: false,
            },
            seatUsage: { currentUsers: 8, maxUsers: 15 },
            plans: listPublicPlans(),
            pspConfigured: true,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/billing/invoices')) {
        return new Response(JSON.stringify({ invoices: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    await withBillingTabDom(
      { tenantId: 'tenant-1', tenantName: 'Alpha', canManageBilling: true },
      mockFetch,
      async ({ container }) => {
        const proAction = container.querySelector('[data-testid="plan-action-pro"]') as HTMLButtonElement | null;
        const entAction = container.querySelector('[data-testid="plan-action-enterprise"]') as HTMLButtonElement | null;
        const seatWarn = container.querySelector('[data-testid="plan-seat-warning-pro"]');

        assert.ok(proAction, 'Pro action button must render');
        assert.ok(entAction, 'Enterprise action button must render');
        assert.match(proAction.textContent || '', /Downgrade to Pro/);
        assert.match(entAction.textContent || '', /Upgrade to Enterprise/);
        assert.equal(proAction.disabled, true, 'Downgrade to Pro (5 seats) must be disabled when 8 seats are active');
        assert.ok(seatWarn, 'Seat warning must explain how many seats to free');
        assert.match(seatWarn.textContent || '', /Free at least 3 workspace seats/);
        assert.equal(entAction.disabled, false, 'Upgrade to Enterprise must be enabled');
      }
    );
  });

  it('displays remaining access date, canceled banner, and Resubscribe button calling POST /api/billing/create-checkout-session when status is canceled', async () => {
    let checkoutPayload: Record<string, unknown> | null = null;
    let resumeCalled = false;
    let redirectedUrl: string | null = null;
    const futurePeriodEnd = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();

    const mockFetch: typeof fetch = async (input: any, init?: any) => {
      const url = String(input);
      if (url.includes('/api/billing/subscription/resume')) {
        resumeCalled = true;
        return new Response('{}', { status: 409 });
      }
      if (url.includes('/api/billing/create-checkout-session') && init?.method === 'POST') {
        checkoutPayload = JSON.parse(String(init.body || '{}'));
        return new Response(
          JSON.stringify({
            sessionId: 'pf_resub_1',
            checkoutUrl: 'https://sandbox.payfast.co.za/eng/process?m_payment_id=pf_resub_1',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/billing/subscription')) {
        return new Response(
          JSON.stringify({
            subscription: {
              tenantId: 'tenant-1',
              planId: 'pro',
              status: 'canceled',
              currentPeriodStart: '2026-12-01T00:00:00.000Z',
              currentPeriodEnd: futurePeriodEnd,
              exportQuota: 50,
              exportsUsed: 10,
              maxUsers: 5,
              monthlyPriceZar: 299,
              cancelAtPeriodEnd: true,
              canceledAt: '2026-12-10T00:00:00.000Z',
            },
            seatUsage: { currentUsers: 2, maxUsers: 5 },
            plans: listPublicPlans(),
            pspConfigured: true,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/billing/invoices')) {
        return new Response(JSON.stringify({ invoices: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    await withBillingTabDom(
      {
        tenantId: 'tenant-1',
        tenantName: 'Alpha',
        canManageBilling: true,
        onCheckoutRedirect: (url) => {
          redirectedUrl = url;
        },
      },
      mockFetch,
      async ({ container }) => {
        const cancelBtn = container.querySelector('[data-testid="cancel-auto-renewal-btn"]');
        const legacyResumeBtn = container.querySelector('[data-testid="resume-auto-renewal-btn"]');
        const resubscribeBtn = container.querySelector('[data-testid="resubscribe-btn"]') as HTMLButtonElement | null;
        const periodDate = container.querySelector('[data-testid="billing-period-date"]');
        const canceledBanner = container.querySelector('[data-testid="billing-canceled-banner"]');

        assert.equal(cancelBtn, null, 'Cancel button must be hidden when subscription is canceled');
        assert.equal(legacyResumeBtn, null, 'Broken Resume Auto-Renewal button must not render');
        assert.ok(resubscribeBtn, 'Resubscribe button must render for canceled subscriptions');
        assert.match(resubscribeBtn.textContent || '', /Resubscribe/);
        assert.ok(periodDate, 'Remaining access date must render');
        assert.match(periodDate.textContent || '', /Active until /);
        assert.ok(canceledBanner, 'Canceled status banner must render');
        assert.match(canceledBanner.textContent || '', /continue until/i);
        assert.match(canceledBanner.textContent || '', /new PayFast checkout/i);

        await act(async () => {
          resubscribeBtn.click();
          await Promise.resolve();
          await Promise.resolve();
        });

        assert.equal(resumeCalled, false, 'Clicking Resubscribe must never call /api/billing/subscription/resume');
        assert.ok(checkoutPayload, 'Clicking Resubscribe must POST to /api/billing/create-checkout-session');
        assert.equal(checkoutPayload?.planId, 'pro');
        assert.equal(
          redirectedUrl,
          'https://sandbox.payfast.co.za/eng/process?m_payment_id=pf_resub_1'
        );
      }
    );
  });

  it('explains continued access until currentPeriodEnd and new checkout reactivation in the cancel confirmation dialog', async () => {
    const { buildCancelConfirmationDescription } = await import('@/components/settings/BillingPlansTab');
    const description = buildCancelConfirmationDescription('Pro', '2027-01-15T00:00:00.000Z');
    assert.match(description, /stop immediately/i);
    assert.match(description, /Pro paid access continues until/i);
    assert.match(description, /new PayFast checkout/i);
  });

  it('renders read-only plan & quota summary for non-admin members without manage_billing jargon or invoices', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input: any) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('/api/billing/subscription')) {
        return new Response(
          JSON.stringify({
            subscription: {
              tenantId: 'tenant-1',
              planId: 'team',
              status: 'active',
              currentPeriodStart: '2026-12-01T00:00:00.000Z',
              currentPeriodEnd: '2027-01-01T00:00:00.000Z',
              exportQuota: 200,
              exportsUsed: 42,
              maxUsers: 15,
              monthlyPriceZar: 660,
              cancelAtPeriodEnd: false,
            },
            seatUsage: { currentUsers: 6, maxUsers: 15 },
            plans: listPublicPlans(),
            pspConfigured: true,
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 403 });
    };

    await withBillingTabDom(
      { tenantId: 'tenant-1', tenantName: 'Alpha', canManageBilling: false },
      mockFetch,
      async ({ container }) => {
        const text = container.textContent || '';
        assert.ok(container.querySelector('[data-testid="billing-readonly-banner"]'), 'Read-only banner must render');
        assert.equal(text.includes('manage_billing'), false, 'Must not expose raw manage_billing permission identifier');
        assert.equal(container.querySelector('[data-testid="billing-seat-usage"]')?.textContent?.trim(), '6 / 15');
        assert.equal(container.querySelector('[data-testid="billing-export-quota"]')?.textContent?.trim(), '42 / 200');
        assert.equal(container.querySelector('[data-testid="billing-invoices-section"]'), null, 'Invoices must be hidden for non-admins');
        assert.equal(container.querySelector('[data-testid="cancel-auto-renewal-btn"]'), null, 'Cancel button must be hidden');
        assert.equal(container.querySelector('[data-testid="plan-action-enterprise"]'), null, 'Plan mutation buttons must be hidden');
        assert.equal(
          requestedUrls.some((u) => u.includes('/api/billing/invoices')),
          false,
          'Non-admin read-only view must not request /api/billing/invoices'
        );
      }
    );
  });

  it('renders invoice history table with an accessible caption and scope="col" on every column header', async () => {
    const mockFetch: typeof fetch = async (input: any) => {
      const url = String(input);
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
          { status: 200 }
        );
      }
      if (url.includes('/api/billing/invoices')) {
        return new Response(
          JSON.stringify({
            invoices: [
              {
                id: 'inv-1',
                invoiceNumber: 'INV-2026-0001',
                createdAt: '2026-12-01T00:00:00.000Z',
                description: 'Pro Plan — Monthly',
                vatZar: 39,
                amountZar: 299,
                status: 'succeeded',
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    };

    await withBillingTabDom(
      { tenantId: 'tenant-1', tenantName: 'Alpha', canManageBilling: true },
      mockFetch,
      async ({ container }) => {
        const table = container.querySelector('table');
        assert.ok(table, 'Invoice history table must render');
        const caption = table.querySelector('caption');
        assert.ok(caption, 'Invoice history table must render a <caption>');
        assert.match(caption.textContent || '', /Billing invoice history/);
        const headers = Array.from(table.querySelectorAll('thead th'));
        assert.equal(headers.length, 7, 'Invoice history table must render 7 column headers');
        for (const th of headers) {
          assert.equal(th.getAttribute('scope'), 'col', `Header "${th.textContent}" must declare scope="col"`);
        }
      }
    );
  });

  it('renders companion /pilot link when PSP is unconfigured and highlights requested plan card for billing admins only', async () => {
    const mockFetch: typeof fetch = async (input: any) => {
      const url = String(input);
      if (url.includes('/api/billing/subscription')) {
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
            pspConfigured: false,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/billing/invoices')) {
        return new Response(JSON.stringify({ invoices: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    await withBillingTabDom(
      { tenantId: 'tenant-1', tenantName: 'Alpha', canManageBilling: true, highlightedPlanId: 'team' },
      mockFetch,
      async ({ container }) => {
        const bannerLink = container.querySelector(
          '[data-testid="billing-psp-banner-pilot-link"]'
        ) as HTMLAnchorElement | null;
        assert.ok(bannerLink, 'PSP unconfigured banner must include a companion /pilot link');
        assert.equal(
          bannerLink.getAttribute('href'),
          '/pilot?intent=team_workspace&source=billing_plans'
        );

        const teamCard = container.querySelector('[data-testid="plan-card-team"]');
        const proCard = container.querySelector('[data-testid="plan-card-pro"]');
        assert.equal(teamCard?.getAttribute('data-highlighted'), 'true');
        assert.equal(proCard?.getAttribute('data-highlighted'), null);
        assert.ok(
          container.querySelector('[data-testid="plan-highlighted-badge-team"]'),
          'Highlighted paid plan card must render Selected badge for billing admins'
        );
      }
    );

    await withBillingTabDom(
      { tenantId: 'tenant-1', tenantName: 'Alpha', canManageBilling: false, highlightedPlanId: 'team' },
      mockFetch,
      async ({ container }) => {
        const teamCard = container.querySelector('[data-testid="plan-card-team"]');
        assert.equal(
          teamCard?.getAttribute('data-highlighted'),
          null,
          'Read-only members must not see highlighted billing upgrade cards'
        );
        assert.equal(container.querySelector('[data-testid="plan-highlighted-badge-team"]'), null);
      }
    );
  });

  it('downloads server-generated PDF tax invoice from /api/billing/invoices/:invoiceId/pdf', async () => {
    const requestedUrls: Array<{ url: string; authHeader: string | null }> = [];
    const mockFetch: typeof fetch = async (input: any, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      requestedUrls.push({ url, authHeader: headers.get('Authorization') });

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
              exportsUsed: 3,
              maxUsers: 5,
              monthlyPriceZar: 299,
              cancelAtPeriodEnd: false,
            },
            seatUsage: { currentUsers: 2, maxUsers: 5 },
            plans: listPublicPlans(),
            pspConfigured: true,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/billing/invoices/tx_pdf_1/pdf')) {
        return new Response(Buffer.from('%PDF-1.7\n%mock-invoice'), {
          status: 200,
          headers: { 'Content-Type': 'application/pdf' },
        });
      }
      if (url.includes('/api/billing/invoices')) {
        return new Response(
          JSON.stringify({
            invoices: [
              {
                id: 'tx_pdf_1',
                gatewayPaymentId: 'pf_777',
                tenantId: 'tenant-1',
                amountZar: 299,
                subtotalZar: 260,
                vatZar: 39,
                currency: 'ZAR',
                status: 'succeeded',
                gatewayId: 'payfast',
                planId: 'pro',
                invoiceNumber: 'CW-2026-0777',
                description: 'CapeWise Pro Plan',
                createdAt: '2026-12-10T10:00:00.000Z',
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    };

    await withBillingTabDom(
      { tenantId: 'tenant-1', tenantName: 'Alpha', canManageBilling: true },
      mockFetch,
      async ({ dom, container }) => {
        const downloadBtn = container.querySelector(
          'button[aria-label="Download tax invoice PDF CW-2026-0777"]'
        ) as HTMLButtonElement | null;
        assert.ok(downloadBtn, 'Invoice row must render Download tax invoice PDF button');

        let downloadedFilename = '';
        const origCreateElement = dom.window.document.createElement.bind(dom.window.document);
        dom.window.URL.createObjectURL = () => 'blob:mock-pdf';
        dom.window.URL.revokeObjectURL = () => {};
        const prevGlobalUrl = globalThis.URL;
        (globalThis as unknown as { URL: typeof dom.window.URL }).URL = dom.window.URL;
        dom.window.document.createElement = ((tag: string, options?: ElementCreationOptions) => {
          const el = origCreateElement(tag, options);
          if (tag.toLowerCase() === 'a') {
            el.click = () => {
              downloadedFilename = (el as HTMLAnchorElement).download;
            };
          }
          return el;
        }) as typeof dom.window.document.createElement;

        try {
          await act(async () => {
            downloadBtn.click();
            await Promise.resolve();
            await Promise.resolve();
          });

          const pdfCall = requestedUrls.find((c) =>
            c.url.includes('/api/billing/invoices/tx_pdf_1/pdf')
          );
          assert.ok(pdfCall, 'Must fetch server PDF endpoint /api/billing/invoices/tx_pdf_1/pdf');
          assert.equal(pdfCall.authHeader, 'Bearer mock-id-token');
          assert.equal(downloadedFilename, 'CW-2026-0777.pdf');
        } finally {
          (globalThis as unknown as { URL: typeof prevGlobalUrl }).URL = prevGlobalUrl;
        }
      }
    );
  });

  it('supports Annual billing toggle, live credit balance meter, credit pack checkout, and Update Payment Method via customer portal', async () => {
    const checkoutPayloads: Array<Record<string, unknown>> = [];
    let portalCalled = false;
    const redirectedUrls: string[] = [];

    const mockFetch: typeof fetch = async (input: any, init?: any) => {
      const url = String(input);
      if (url.includes('/api/billing/create-customer-portal') && init?.method === 'POST') {
        portalCalled = true;
        return new Response(
          JSON.stringify({
            capabilities: {
              canUpgrade: true,
              canDowngrade: true,
              canDowngradeToFree: true,
              canCancelAutoRenewal: true,
              canResubscribe: false,
              canUpdatePaymentMethod: true,
              canPurchaseCreditPacks: true,
              canSwitchBillingCycle: true,
              canViewInvoices: true,
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/billing/create-checkout-session') && init?.method === 'POST') {
        checkoutPayloads.push(JSON.parse(String(init.body || '{}')));
        return new Response(
          JSON.stringify({
            sessionId: 'pf_test_session',
            checkoutUrl: 'https://sandbox.payfast.co.za/eng/process?m_payment_id=pf_test_session',
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/billing/subscription')) {
        return new Response(
          JSON.stringify({
            subscription: {
              tenantId: 'tenant-1',
              planId: 'pro',
              billingCycle: 'monthly',
              status: 'active',
              currentPeriodStart: '2026-12-01T00:00:00.000Z',
              currentPeriodEnd: '2027-01-01T00:00:00.000Z',
              exportQuota: 50,
              exportsUsed: 12,
              maxUsers: 5,
              monthlyPriceZar: 299,
              cancelAtPeriodEnd: false,
            },
            seatUsage: { currentUsers: 1, maxUsers: 5 },
            creditBalance: {
              tenantId: 'tenant-1',
              balance: 12,
              reserved: 0,
              lifetimeGranted: 15,
              lifetimeConsumed: 3,
              updatedAt: '2026-12-10T00:00:00.000Z',
            },
            plans: listPublicPlans(),
            pspConfigured: true,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/billing/invoices')) {
        return new Response(JSON.stringify({ invoices: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    await withBillingTabDom(
      {
        tenantId: 'tenant-1',
        tenantName: 'Alpha',
        canManageBilling: true,
        onCheckoutRedirect: (url) => redirectedUrls.push(url),
      },
      mockFetch,
      async ({ container }) => {
        assert.equal(portalCalled, true, 'BillingPlansTab must query POST /api/billing/create-customer-portal');

        // Live credit balance meter renders available credits
        const creditMeter = container.querySelector('[data-testid="billing-credit-balance"]');
        assert.ok(creditMeter, 'Live credit balance meter must render');
        assert.match(creditMeter.textContent || '', /12/);

        // Switch to annual billing cycle
        const annualBtn = container.querySelector('[data-testid="billing-toggle-annual"]') as HTMLButtonElement | null;
        assert.ok(annualBtn, 'Annual billing toggle must render');
        await act(async () => {
          annualBtn.click();
        });
        const teamCard = container.querySelector('[data-testid="plan-card-team"]');
        assert.match(teamCard?.textContent || '', /R\s?5[,\s\u00a0]940/, 'Annual Team price R5,940 must render');

        // Buy 15-credit pack
        const buyPack15 = container.querySelector('[data-testid="buy-credit-pack-pack_15"]') as HTMLButtonElement | null;
        assert.ok(buyPack15, '15-credit pack buy button must render');
        await act(async () => {
          buyPack15.click();
          await Promise.resolve();
          await Promise.resolve();
        });

        assert.equal(checkoutPayloads.length, 1);
        assert.equal(checkoutPayloads[0].packId, 'pack_15');

        // Update Payment Method opens confirm dialog and triggers replacement PayFast checkout
        const updatePmBtn = container.querySelector('[data-testid="update-payment-method-btn"]') as HTMLButtonElement | null;
        assert.ok(updatePmBtn, 'Update Payment Method button must render for active paid subscriptions');
        await act(async () => {
          updatePmBtn.click();
          await new Promise((r) => setTimeout(r, 35));
        });

        const continuePayFastBtn = Array.from(document.querySelectorAll('button')).find((b) =>
          /Continue to PayFast/i.test(b.textContent || '')
        ) as HTMLButtonElement | undefined;
        assert.ok(continuePayFastBtn, 'Payment method confirmation dialog must render Continue to PayFast');
        await act(async () => {
          continuePayFastBtn.click();
          await new Promise((r) => setTimeout(r, 35));
        });

        assert.equal(checkoutPayloads.length, 2);
        assert.equal(checkoutPayloads[1].paymentMethodUpdate, true);
        assert.equal(checkoutPayloads[1].planId, 'pro');
        assert.equal(redirectedUrls.length, 2);
      }
    );
  });

  it('enables Downgrade to Free when seats <= 1 and opens period-end cancellation wired to POST /api/billing/subscription/cancel', async () => {
    let cancelPayload: Record<string, unknown> | null = null;

    const mockFetch: typeof fetch = async (input: any, init?: any) => {
      const url = String(input);
      if (url.includes('/api/billing/subscription/cancel') && init?.method === 'POST') {
        cancelPayload = JSON.parse(String(init.body || '{}'));
        return new Response(
          JSON.stringify({
            subscription: {
              tenantId: 'tenant-1',
              planId: 'pro',
              status: 'canceled',
              currentPeriodStart: '2026-12-01T00:00:00.000Z',
              currentPeriodEnd: '2027-01-01T00:00:00.000Z',
              exportQuota: 50,
              exportsUsed: 5,
              maxUsers: 5,
              monthlyPriceZar: 299,
              cancelAtPeriodEnd: true,
            },
          }),
          { status: 200 }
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
            seatUsage: { currentUsers: 1, maxUsers: 5 },
            plans: listPublicPlans(),
            pspConfigured: true,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/billing/invoices')) {
        return new Response(JSON.stringify({ invoices: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    await withBillingTabDom(
      { tenantId: 'tenant-1', tenantName: 'Alpha', canManageBilling: true },
      mockFetch,
      async ({ dom, container }) => {
        const freeBtn = container.querySelector('[data-testid="plan-action-free"]') as HTMLButtonElement | null;
        assert.ok(freeBtn, 'Downgrade to Free button must render on paid plans');
        assert.equal(freeBtn.disabled, false, 'Downgrade to Free must be enabled when seats <= 1');
        assert.match(freeBtn.textContent || '', /Downgrade to Free/);

        await act(async () => {
          freeBtn.click();
          await new Promise((r) => setTimeout(r, 35));
        });

        const confirmBtn = Array.from(
          dom.window.document.querySelectorAll('button') as NodeListOf<HTMLButtonElement>
        ).find((b) =>
          /Confirm Downgrade to Free/i.test(b.textContent || '')
        );
        assert.ok(confirmBtn, 'Period-end cancellation confirmation button must appear');

        await act(async () => {
          confirmBtn.click();
          await new Promise((r) => setTimeout(r, 35));
        });

        assert.ok(cancelPayload, 'Confirming Downgrade to Free must POST to /api/billing/subscription/cancel');
        assert.equal(cancelPayload?.downgradeToFree, true);
      }
    );
  });

  it('renders a parcel and feature upgrade context banner with Return to parcel link when upgradeContextErf is provided', async () => {
    const mockFetch: typeof fetch = async (input: any) => {
      const url = String(input);
      if (url.includes('/api/billing/subscription')) {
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
            pspConfigured: true,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/billing/invoices')) {
        return new Response(JSON.stringify({ invoices: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    await withBillingTabDom(
      {
        tenantId: 'tenant-1',
        tenantName: 'Alpha',
        canManageBilling: true,
        highlightedPlanId: 'pro',
        upgradeContextErf: '1029',
        upgradeContextSource: 'sectional-units',
      },
      mockFetch,
      async ({ container }) => {
        const banner = container.querySelector('[data-testid="billing-upgrade-context-banner"]');
        assert.ok(banner, 'Upgrade context banner must render when upgradeContextErf is set');
        assert.match(banner.textContent || '', /Sectional Units Roster/);
        assert.match(banner.textContent || '', /Erf 1029/);

        const returnLink = container.querySelector(
          '[data-testid="billing-return-to-parcel-link"]'
        ) as HTMLAnchorElement | null;
        assert.ok(returnLink, 'Return to parcel link must render inside upgrade context banner');
        assert.equal(returnLink.getAttribute('href'), '/app/map?erf=1029');

        const proCard = container.querySelector('[data-testid="plan-card-pro"]');
        assert.equal(proCard?.getAttribute('data-highlighted'), 'true');
      }
    );
  });

  it('syncs billingCycle when initialBillingCycle prop changes after mount without overriding subsequent manual toggles', async () => {
    const mockFetch: typeof fetch = async (input: any) => {
      const url = String(input);
      if (url.includes('/api/billing/subscription')) {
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
            pspConfigured: true,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/billing/invoices')) {
        return new Response(JSON.stringify({ invoices: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    const baseProps: BillingPlansTabProps = {
      tenantId: 'tenant-1',
      tenantName: 'Alpha',
      canManageBilling: true,
      initialBillingCycle: 'monthly',
    };

    await withBillingTabDom(baseProps, mockFetch, async ({ container, rerender }) => {
      const proCard = () => container.querySelector('[data-testid="plan-card-pro"]');
      const monthlyBtn = () =>
        container.querySelector('[data-testid="billing-toggle-monthly"]') as HTMLButtonElement | null;
      const annualBtn = () =>
        container.querySelector('[data-testid="billing-toggle-annual"]') as HTMLButtonElement | null;

      // Starts on monthly (R299)
      assert.match(proCard()?.textContent || '', /R\s?299/);

      // Deep-link prop changes to annual while mounted -> syncs to annual (R2,691)
      await rerender({ ...baseProps, initialBillingCycle: 'annual' });
      assert.match(proCard()?.textContent || '', /R\s?2[,\s\u00a0]691/);

      // Manual click back to monthly stays monthly even on subsequent re-render with same prop
      await act(async () => {
        monthlyBtn()?.click();
      });
      assert.match(proCard()?.textContent || '', /R\s?299/);

      await rerender({ ...baseProps, initialBillingCycle: 'annual', highlightedPlanId: 'pro' });
      assert.match(
        proCard()?.textContent || '',
        /R\s?299/,
        'Manual toggle must not be overwritten when initialBillingCycle prop value did not change'
      );

      // Manual click to annual works immediately
      await act(async () => {
        annualBtn()?.click();
      });
      assert.match(proCard()?.textContent || '', /R\s?2[,\s\u00a0]691/);
    });
  });

  it('scrolls highlighted credit pack card into view on arrival respecting prefers-reduced-motion', async () => {
    const mockFetch: typeof fetch = async (input: any) => {
      const url = String(input);
      if (url.includes('/api/billing/subscription')) {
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
            pspConfigured: true,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/billing/invoices')) {
        return new Response(JSON.stringify({ invoices: [] }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    };

    // 1. Default motion preference -> smooth scroll once
    const smoothScrollCalls: Array<{ testId: string | null; arg: unknown }> = [];
    await withBillingTabDom(
      {
        tenantId: 'tenant-1',
        tenantName: 'Alpha',
        canManageBilling: true,
        highlightedPackId: 'pack_15',
      },
      mockFetch,
      async ({ container }) => {
        assert.equal(smoothScrollCalls.length, 1, 'Highlighted pack card must scroll into view once on arrival');
        assert.equal(smoothScrollCalls[0].testId, 'billing-credit-pack-pack_15');
        assert.deepEqual(smoothScrollCalls[0].arg, { behavior: 'smooth', block: 'center' });

        // Manual billing toggle must not re-trigger pack scroll
        const annualBtn = container.querySelector('[data-testid="billing-toggle-annual"]') as HTMLButtonElement | null;
        await act(async () => {
          annualBtn?.click();
        });
        assert.equal(smoothScrollCalls.length, 1, 'Unrelated state changes must not re-scroll credit pack card');
      },
      (dom) => {
        dom.window.matchMedia = ((query: string) => ({
          matches: false,
          media: query,
          onchange: null,
          addListener: () => {},
          removeListener: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => false,
        })) as unknown as typeof dom.window.matchMedia;
        dom.window.HTMLElement.prototype.scrollIntoView = function (arg?: boolean | ScrollIntoViewOptions) {
          smoothScrollCalls.push({ testId: this.getAttribute('data-testid'), arg });
        };
      }
    );

    // 2. Reduced motion preference -> auto scroll
    const reducedScrollCalls: Array<{ testId: string | null; arg: unknown }> = [];
    await withBillingTabDom(
      {
        tenantId: 'tenant-1',
        tenantName: 'Alpha',
        canManageBilling: true,
        highlightedPackId: 'pack_15',
      },
      mockFetch,
      async () => {
        assert.equal(reducedScrollCalls.length, 1);
        assert.equal(reducedScrollCalls[0].testId, 'billing-credit-pack-pack_15');
        assert.deepEqual(reducedScrollCalls[0].arg, { behavior: 'auto', block: 'center' });
      },
      (dom) => {
        dom.window.matchMedia = ((query: string) => ({
          matches: query === '(prefers-reduced-motion: reduce)',
          media: query,
          onchange: null,
          addListener: () => {},
          removeListener: () => {},
          addEventListener: () => {},
          removeEventListener: () => {},
          dispatchEvent: () => false,
        })) as unknown as typeof dom.window.matchMedia;
        dom.window.HTMLElement.prototype.scrollIntoView = function (arg?: boolean | ScrollIntoViewOptions) {
          reducedScrollCalls.push({ testId: this.getAttribute('data-testid'), arg });
        };
      }
    );
  });
});
