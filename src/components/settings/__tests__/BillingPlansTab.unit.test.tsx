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
  BILLING_RETURN_MAX_POLL_ATTEMPTS,
  BILLING_RETURN_POLL_INTERVAL_MS,
  BillingPlansTab,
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

  it('polls /api/billing/subscription on a bounded schedule when billingReturnStatus is success and stops once settled', async () => {
    let subCalls = 0;
    let settledCallbackCount = 0;

    const mockFetch: typeof fetch = async (input: any) => {
      const url = String(input);
      if (url.includes('/api/billing/subscription')) {
        subCalls += 1;
        const settled = subCalls >= 3;
        return new Response(
          JSON.stringify({
            subscription: {
              tenantId: 'tenant-1',
              planId: settled ? 'pro' : 'free',
              status: 'active',
              currentPeriodStart: '2026-12-01T00:00:00.000Z',
              currentPeriodEnd: settled ? '2027-01-01T00:00:00.000Z' : null,
              exportQuota: settled ? 50 : 2,
              exportsUsed: 0,
              maxUsers: settled ? 5 : 2,
              monthlyPriceZar: settled ? 299 : 0,
              cancelAtPeriodEnd: false,
            },
            seatUsage: { currentUsers: 1, maxUsers: settled ? 5 : 2 },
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

    let nextTimerId = 1;
    let recordedDelay: number | null = null;
    const intervals = new Map<number, () => void>();

    await auth.authStateReady();
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/settings?tab=billing&billing=success',
    });

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevFetch = g.fetch;
    const prevUser = auth.currentUser;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

    (dom.window as unknown as Record<string, unknown>).setInterval = (cb: () => void, delay?: number) => {
      const id = nextTimerId++;
      recordedDelay = delay ?? null;
      intervals.set(id, cb);
      return id;
    };
    (dom.window as unknown as Record<string, unknown>).clearInterval = (id: number) => {
      intervals.delete(id);
    };

    g.window = dom.window;
    g.document = dom.window.document;
    g.fetch = mockFetch;
    g.IS_REACT_ACT_ENVIRONMENT = true;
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
        root.render(
          React.createElement(BillingPlansTab, {
            tenantId: 'tenant-1',
            tenantName: 'Alpha',
            canManageBilling: true,
            billingReturnStatus: 'success',
            onSubscriptionChanged: () => {
              settledCallbackCount += 1;
            },
          })
        );
        await Promise.resolve();
        await Promise.resolve();
      });

      assert.equal(subCalls, 1, 'initial mount must fetch subscription once');
      assert.equal(intervals.size, 1, 'billingReturnStatus=success must schedule background polling');
      assert.equal(recordedDelay, BILLING_RETURN_POLL_INTERVAL_MS);

      // Tick 1: still free
      for (const cb of Array.from(intervals.values())) {
        await act(async () => {
          cb();
          await Promise.resolve();
          await Promise.resolve();
        });
      }
      assert.equal(subCalls, 2);
      assert.equal(intervals.size, 1, 'polling must continue while still on free plan');

      // Tick 2: settled to pro
      for (const cb of Array.from(intervals.values())) {
        await act(async () => {
          cb();
          await Promise.resolve();
          await Promise.resolve();
        });
      }
      assert.equal(subCalls, 3);
      assert.equal(intervals.size, 0, 'polling must stop once subscription settles');
      assert.equal(settledCallbackCount, 1, 'onSubscriptionChanged must fire when settled');
      assert.match(container.textContent || '', /Payment confirmed via PayFast/);
    } finally {
      await act(async () => {
        root.unmount();
      });
      g.fetch = prevFetch;
      (auth as any).currentUser = prevUser;
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });

  it('stops background polling after BILLING_RETURN_MAX_POLL_ATTEMPTS if subscription stays unsettled', async () => {
    let subCalls = 0;
    const mockFetch: typeof fetch = async (input: any) => {
      const url = String(input);
      if (url.includes('/api/billing/subscription')) {
        subCalls += 1;
        return new Response(
          JSON.stringify({
            subscription: {
              tenantId: 'tenant-1',
              planId: 'free',
              status: 'active',
              currentPeriodStart: null,
              currentPeriodEnd: null,
              exportQuota: 2,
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

    let nextTimerId = 1;
    const intervals = new Map<number, () => void>();

    await auth.authStateReady();
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/settings?tab=billing&billing=success',
    });

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevFetch = g.fetch;
    const prevUser = auth.currentUser;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

    (dom.window as unknown as Record<string, unknown>).setInterval = (cb: () => void) => {
      const id = nextTimerId++;
      intervals.set(id, cb);
      return id;
    };
    (dom.window as unknown as Record<string, unknown>).clearInterval = (id: number) => {
      intervals.delete(id);
    };

    g.window = dom.window;
    g.document = dom.window.document;
    g.fetch = mockFetch;
    g.IS_REACT_ACT_ENVIRONMENT = true;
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
        root.render(
          React.createElement(BillingPlansTab, {
            tenantId: 'tenant-1',
            tenantName: 'Alpha',
            canManageBilling: true,
            billingReturnStatus: 'success',
          })
        );
        await Promise.resolve();
        await Promise.resolve();
      });

      assert.equal(intervals.size, 1);
      for (let i = 0; i < BILLING_RETURN_MAX_POLL_ATTEMPTS; i += 1) {
        for (const cb of Array.from(intervals.values())) {
          await act(async () => {
            cb();
            await Promise.resolve();
            await Promise.resolve();
          });
        }
      }

      assert.equal(subCalls, 1 + BILLING_RETURN_MAX_POLL_ATTEMPTS);
      assert.equal(intervals.size, 0, 'polling must stop at BILLING_RETURN_MAX_POLL_ATTEMPTS');
      assert.match(container.textContent || '', /Automatic checks paused/);
    } finally {
      await act(async () => {
        root.unmount();
      });
      g.fetch = prevFetch;
      (auth as any).currentUser = prevUser;
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
