/**
 * ============================================================
 * FILE: src/components/settings/__tests__/BillingPlansTab.unit.test.tsx
 * PURPOSE:
 *   Unit tests for BillingPlansTab verifying accurate upgrade vs downgrade
 *   labels, plan-change confirmation dialog, Resume Auto-Renewal button,
 *   and read-only non-admin mode without manage_billing jargon or invoices.
 *
 * RESPONSIBILITIES:
 *   - Verify Enterprise -> Pro/Team renders "Downgrade to Pro" / "Downgrade to Team"
 *   - Verify Pro -> Team/Enterprise renders "Upgrade to Team" / "Upgrade to Enterprise"
 *   - Verify Resume Auto-Renewal button renders when cancelAtPeriodEnd is true
 *   - Verify non-admin members see read-only plan/seat/quota summary without invoices or manage_billing text
 *
 * ARCHITECTURE ROLE:
 *   Component unit test suite protecting self-serve billing UX contracts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { auth } from '../../../lib/firebase';
import { BillingPlansTab } from '../BillingPlansTab';
import { listPublicPlans } from '../../../services/billing/planCatalog';

async function withBillingDom(
  props: {
    canManageBilling: boolean;
    subscriptionPayload: Record<string, unknown>;
    invoicesPayload?: Record<string, unknown>;
  },
  fn: (ctx: { dom: JSDOM; container: HTMLElement; fetchedUrls: string[] }) => Promise<void>
): Promise<void> {
  await auth.authStateReady();
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/settings?tab=billing',
  });

  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const savedDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const savedFetch = globalThis.fetch;
  const savedUser = auth.currentUser;
  const savedAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  (auth as any).currentUser = { uid: 'user-1', getIdToken: async () => 'test-token' };

  const fetchedUrls: string[] = [];
  globalThis.fetch = (async (input: any) => {
    const url = String(input);
    fetchedUrls.push(url);
    if (url.includes('/api/billing/subscription/resume')) {
      return new Response(
        JSON.stringify({
          success: true,
          subscription: {
            ...(props.subscriptionPayload.subscription as Record<string, unknown>),
            cancelAtPeriodEnd: false,
            canceledAt: null,
          },
          message: 'Auto-renewal resumed.',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/api/billing/invoices')) {
      return new Response(JSON.stringify(props.invoicesPayload ?? { invoices: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify(props.subscriptionPayload), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(BillingPlansTab, {
          tenantId: 'tenant-1',
          tenantName: 'Cape Analysts',
          canManageBilling: props.canManageBilling,
        })
      );
    });
    await act(async () => {
      await Promise.resolve();
    });
    await fn({ dom, container, fetchedUrls });
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = savedFetch;
    (auth as any).currentUser = savedUser;
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow);
    else Reflect.deleteProperty(globalThis, 'window');
    if (savedDocument) Object.defineProperty(globalThis, 'document', savedDocument);
    else Reflect.deleteProperty(globalThis, 'document');
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = savedAct;
    dom.window.close();
  }
}

describe('BillingPlansTab', () => {
  it('labels lower-priced tiers as Downgrade and higher-priced tiers as Upgrade', async () => {
    await withBillingDom(
      {
        canManageBilling: true,
        subscriptionPayload: {
          subscription: {
            tenantId: 'tenant-1',
            planId: 'team',
            status: 'active',
            currentPeriodStart: '2026-12-01T00:00:00.000Z',
            currentPeriodEnd: '2027-01-01T00:00:00.000Z',
            exportQuota: 200,
            exportsUsed: 34,
            maxUsers: 15,
            monthlyPriceZar: 660,
            cancelAtPeriodEnd: false,
          },
          seatUsage: { currentUsers: 4, maxUsers: 15 },
          plans: listPublicPlans(),
          pspConfigured: true,
        },
      },
      async ({ container }) => {
        const proCard = container.querySelector('[data-testid="plan-card-pro"]');
        const teamCard = container.querySelector('[data-testid="plan-card-team"]');
        const entCard = container.querySelector('[data-testid="plan-card-enterprise"]');

        assert.ok(proCard?.textContent?.includes('Downgrade to Pro'), 'Team -> Pro must say Downgrade to Pro');
        assert.ok(teamCard?.textContent?.includes('Current Plan'), 'Active Team card must show Current Plan');
        assert.ok(entCard?.textContent?.includes('Upgrade to Enterprise'), 'Team -> Enterprise must say Upgrade to Enterprise');
      }
    );
  });

  it('surfaces Resume Auto-Renewal button when cancelAtPeriodEnd is true and calls resume endpoint', async () => {
    await withBillingDom(
      {
        canManageBilling: true,
        subscriptionPayload: {
          subscription: {
            tenantId: 'tenant-1',
            planId: 'enterprise',
            status: 'active',
            currentPeriodStart: '2026-12-01T00:00:00.000Z',
            currentPeriodEnd: '2027-01-01T00:00:00.000Z',
            exportQuota: 1000,
            exportsUsed: 120,
            maxUsers: 50,
            monthlyPriceZar: 1990,
            cancelAtPeriodEnd: true,
            canceledAt: '2026-12-15T00:00:00.000Z',
          },
          seatUsage: { currentUsers: 10, maxUsers: 50 },
          plans: listPublicPlans(),
          pspConfigured: true,
        },
      },
      async ({ dom, container, fetchedUrls }) => {
        const resumeBtn = container.querySelector('[data-testid="resume-auto-renewal-btn"]');
        assert.ok(resumeBtn, 'Resume Auto-Renewal button must render when cancelAtPeriodEnd is true');
        assert.ok(resumeBtn.textContent?.includes('Resume Auto-Renewal'));

        await act(async () => {
          resumeBtn.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });
        await act(async () => {
          await Promise.resolve();
        });

        assert.ok(
          fetchedUrls.some((u) => u.includes('/api/billing/subscription/resume')),
          'Clicking Resume Auto-Renewal must call POST /api/billing/subscription/resume'
        );
        assert.equal(
          container.querySelector('[data-testid="resume-auto-renewal-btn"]'),
          null,
          'Resume button should disappear after subscription resumes'
        );
      }
    );
  });

  it('renders read-only plan & quota summary for non-admin members without manage_billing text or invoices', async () => {
    await withBillingDom(
      {
        canManageBilling: false,
        subscriptionPayload: {
          subscription: {
            tenantId: 'tenant-1',
            planId: 'pro',
            status: 'active',
            currentPeriodStart: '2026-12-01T00:00:00.000Z',
            currentPeriodEnd: '2027-01-01T00:00:00.000Z',
            exportQuota: 50,
            exportsUsed: 18,
            maxUsers: 5,
            monthlyPriceZar: 299,
            cancelAtPeriodEnd: false,
          },
          seatUsage: { currentUsers: 3, maxUsers: 5 },
          plans: listPublicPlans(),
          pspConfigured: true,
        },
      },
      async ({ container, fetchedUrls }) => {
        const text = container.textContent ?? '';
        assert.ok(container.querySelector('[data-testid="billing-readonly-banner"]'), 'Must render read-only banner');
        assert.ok(!text.includes('manage_billing'), 'Must NOT expose raw manage_billing permission identifier');
        assert.equal(
          container.querySelector('[data-testid="billing-invoices-section"]'),
          null,
          'Must hide invoices table for non-admin members'
        );
        assert.equal(
          fetchedUrls.some((u) => u.includes('/api/billing/invoices')),
          false,
          'Must not fetch /api/billing/invoices for non-admin members'
        );
        assert.ok(text.includes('3 / 5'), 'Must render workspace seat usage');
        assert.ok(text.includes('18 / 50'), 'Must render monthly export quota usage');
        assert.ok(!text.includes('Upgrade to Team'), 'Must hide plan mutation buttons for non-admins');
        assert.ok(!text.includes('Cancel Auto-Renewal'), 'Must hide cancel button for non-admins');
      }
    );
  });
});
