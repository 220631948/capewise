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
import {
  BillingPlansTab,
  buildCancelConfirmationDescription,
  type BillingPlansTabProps,
} from '@/components/settings/BillingPlansTab';
import { listPublicPlans } from '@/services/billing/planCatalog';

async function withBillingTabDom(
  props: BillingPlansTabProps,
  fetchImpl: typeof fetch,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  await auth.authStateReady();
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/settings?tab=billing',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevFetch = globalThis.fetch;
  const prevUser = auth.currentUser;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  const prevGetComputedStyle = (globalThis as Record<string, unknown>).getComputedStyle;
  const prevRaf = (globalThis as Record<string, unknown>).requestAnimationFrame;
  const prevCaf = (globalThis as Record<string, unknown>).cancelAnimationFrame;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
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

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    (auth as any).currentUser = prevUser;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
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

  it('explains continued access until currentPeriodEnd and new checkout reactivation in the cancel confirmation dialog', () => {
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
        (globalThis as any).URL = dom.window.URL;
        dom.window.document.createElement = ((tag: string, options?: any) => {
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
          (globalThis as any).URL = prevGlobalUrl;
        }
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
});
