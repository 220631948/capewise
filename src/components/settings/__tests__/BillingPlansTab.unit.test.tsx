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
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  await auth.authStateReady();
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/settings?tab=billing',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const prevElement = (globalThis as Record<string, unknown>).Element;
  const prevNode = (globalThis as Record<string, unknown>).Node;
  const prevEventTarget = (globalThis as Record<string, unknown>).EventTarget;
  const prevEvent = (globalThis as Record<string, unknown>).Event;
  const prevCustomEvent = (globalThis as Record<string, unknown>).CustomEvent;
  const prevMutationObserver = (globalThis as Record<string, unknown>).MutationObserver;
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
  (globalThis as Record<string, unknown>).EventTarget = dom.window.EventTarget;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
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

    await fn({ dom, container });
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
    (globalThis as Record<string, unknown>).EventTarget = prevEventTarget;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).MutationObserver = prevMutationObserver;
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

  it('renders Resume Auto-Renewal when cancelAtPeriodEnd is true and calls POST /api/billing/subscription/resume', async () => {
    let resumeCalled = false;
    const mockFetch: typeof fetch = async (input: any, init?: any) => {
      const url = String(input);
      if (url.includes('/api/billing/subscription/resume') && init?.method === 'POST') {
        resumeCalled = true;
        return new Response(
          JSON.stringify({
            success: true,
            subscription: {
              tenantId: 'tenant-1',
              planId: 'pro',
              status: 'active',
              currentPeriodStart: '2026-12-01T00:00:00.000Z',
              currentPeriodEnd: '2027-01-01T00:00:00.000Z',
              exportQuota: 50,
              exportsUsed: 10,
              maxUsers: 5,
              monthlyPriceZar: 299,
              cancelAtPeriodEnd: false,
              canceledAt: null,
            },
            message: 'Auto-renewal resumed.',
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
      { tenantId: 'tenant-1', tenantName: 'Alpha', canManageBilling: true },
      mockFetch,
      async ({ container }) => {
        const cancelBtn = container.querySelector('[data-testid="cancel-auto-renewal-btn"]');
        const resumeBtn = container.querySelector('[data-testid="resume-auto-renewal-btn"]') as HTMLButtonElement | null;

        assert.equal(cancelBtn, null, 'Cancel button must be hidden when cancelAtPeriodEnd is true');
        assert.ok(resumeBtn, 'Resume Auto-Renewal button must render when cancelAtPeriodEnd is true');
        assert.match(resumeBtn.textContent || '', /Resume Auto-Renewal/);

        await act(async () => {
          resumeBtn.click();
          await Promise.resolve();
          await Promise.resolve();
        });

        assert.equal(resumeCalled, true, 'Clicking Resume Auto-Renewal must invoke POST /api/billing/subscription/resume');
        assert.ok(
          container.querySelector('[data-testid="cancel-auto-renewal-btn"]'),
          'Cancel button should reappear once auto-renewal is resumed'
        );
      }
    );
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

  it('requires terms acceptance in plan confirmation dialog and sends consent metadata on confirm', async () => {
    const postBodies: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockFetch: typeof fetch = async (input: any, init?: any) => {
      const url = String(input);
      if (init?.method === 'POST') {
        postBodies.push({
          url,
          body: init.body ? JSON.parse(String(init.body)) : {},
        });
        return new Response(
          JSON.stringify({
            success: true,
            subscription: {
              tenantId: 'tenant-1',
              planId: 'enterprise',
              status: 'active',
              currentPeriodStart: '2026-12-01T00:00:00.000Z',
              currentPeriodEnd: '2027-01-01T00:00:00.000Z',
              exportQuota: 1000,
              exportsUsed: 25,
              maxUsers: 50,
              monthlyPriceZar: 2499,
              cancelAtPeriodEnd: false,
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
            seatUsage: { currentUsers: 4, maxUsers: 15 },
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
        const entAction = container.querySelector('[data-testid="plan-action-enterprise"]') as HTMLButtonElement | null;
        assert.ok(entAction);

        await act(async () => {
          entAction.click();
          await Promise.resolve();
        });

        const checkbox = dom.window.document.querySelector('#billing-plan-terms-accept') as HTMLInputElement | null;
        assert.ok(checkbox, 'Terms acceptance checkbox must render inside confirmation dialog');
        const dialog = checkbox.closest('[role="alertdialog"]') || checkbox.closest('[role="dialog"]') || dom.window.document.body;
        assert.ok(dialog.querySelector('a[href="/terms"]'), 'Dialog must link to /terms');
        assert.ok(dialog.querySelector('a[href="/privacy"]'), 'Dialog must link to /privacy');
        assert.ok(dialog.querySelector('a[href="/terms#refunds"]'), 'Dialog must link to /terms#refunds');
        assert.equal(checkbox.checked, false);

        const confirmBtn = (Array.from(dialog.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          /confirm upgrade/i.test(b.textContent || '')
        );
        assert.ok(confirmBtn, 'Confirm button must render');
        assert.equal(confirmBtn.disabled, true, 'Confirm button must stay disabled until terms are accepted');

        await act(async () => {
          checkbox.click();
        });
        assert.equal(confirmBtn.disabled, false, 'Confirm button must enable after accepting terms');

        await act(async () => {
          confirmBtn.click();
          await Promise.resolve();
          await Promise.resolve();
        });

        assert.equal(postBodies.length, 1);
        assert.equal(postBodies[0].body.termsAccepted, true);
        assert.equal(typeof postBodies[0].body.policyVersion, 'string');
        assert.equal(typeof postBodies[0].body.privacyPolicyVersion, 'string');
        assert.equal(postBodies[0].body.marketingOptIn, false);
      }
    );
  });
});
