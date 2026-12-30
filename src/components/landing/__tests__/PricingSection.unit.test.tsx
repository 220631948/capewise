/**
 * ============================================================
 * FILE: src/components/landing/__tests__/PricingSection.unit.test.tsx
 * PURPOSE:
 *   Unit tests for PricingSection verifying that all four canonical ZAR
 *   plans from PLAN_CATALOG (Pilot Free, Pro R299/mo, Team R660/mo,
 *   Enterprise R1,990/mo) render alongside the guest instant dossier card,
 *   and that subscription CTAs route to /sign-up for logged-out visitors
 *   and /app/settings?tab=billing for billing admins.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import type { User } from 'firebase/auth';
import { JSDOM } from 'jsdom';
import { listPublicPlans } from '@/services/billing/planCatalog';
import type { PricingSectionProps } from '@/components/landing/PricingSection';

async function withPricingDom(
  props: PricingSectionProps,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevElement = globalThis.Element;
  const prevNode = globalThis.Node;
  const prevSVGElement = globalThis.SVGElement;
  const prevGetComputedStyle = globalThis.getComputedStyle;
  const prevMatchMedia = (globalThis as Record<string, unknown>).matchMedia;
  const prevIntersectionObserver = (globalThis as Record<string, unknown>).IntersectionObserver;
  const prevRAF = globalThis.requestAnimationFrame;
  const prevCAF = globalThis.cancelAnimationFrame;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  class MockIntersectionObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  (dom.window as unknown as Record<string, unknown>).matchMedia = () => ({
    matches: true,
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
  (dom.window as unknown as Record<string, unknown>).IntersectionObserver = MockIntersectionObserver;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as Record<string, unknown>).matchMedia = (dom.window as unknown as Record<string, unknown>).matchMedia;
  (globalThis as Record<string, unknown>).IntersectionObserver = MockIntersectionObserver;
  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) => clearTimeout(id);
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const { PricingSection } = await import('@/components/landing/PricingSection');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/'] },
          React.createElement(PricingSection, props)
        )
      );
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).SVGElement = prevSVGElement;
    (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    (globalThis as Record<string, unknown>).matchMedia = prevMatchMedia;
    (globalThis as Record<string, unknown>).IntersectionObserver = prevIntersectionObserver;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRAF;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCAF;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('PricingSection', () => {
  it('renders all four canonical ZAR plans from PLAN_CATALOG and routes guests to /sign-up', async () => {
    await withPricingDom(
      { authOverride: { user: null, role: null } },
      async ({ container }) => {
        const text = container.textContent ?? '';
        const plans = listPublicPlans();
        assert.strictEqual(plans.length, 4, 'PLAN_CATALOG should expose 4 public plans');

        // Anchor for /pricing -> /#pricing redirect and FY2026/27 badge
        const sectionEl = container.querySelector('section#pricing');
        assert.ok(sectionEl, 'PricingSection must expose id="pricing" anchor');
        assert.ok(
          text.includes('FY2026/27 post-SAPOA uniform rates'),
          'PricingSection trust footer must display FY2026/27 post-SAPOA uniform rates'
        );
        assert.ok(!text.includes('FY2025'), 'PricingSection must not display stale FY2025 labels');

        // Guest instant dossier card remains present
        assert.ok(text.includes('Explore & Instant Reports'), 'guest instant dossier card must render');
        assert.ok(text.includes('Buy instant dossier'), 'guest instant dossier CTA must render');

        // All four canonical ZAR plans render with their authoritative prices
        const freeCard = container.querySelector('[data-testid="plan-card-free"]');
        const proCard = container.querySelector('[data-testid="plan-card-pro"]');
        const teamCard = container.querySelector('[data-testid="plan-card-team"]');
        const enterpriseCard = container.querySelector('[data-testid="plan-card-enterprise"]');

        assert.ok(freeCard?.textContent?.includes('Pilot (Free)'), 'Pilot (Free) card must render');
        assert.ok(freeCard?.textContent?.includes('R0'), 'Pilot (Free) must display R0');

        assert.ok(proCard?.textContent?.includes('Pro'), 'Pro card must render');
        assert.ok(proCard?.textContent?.includes('R299'), 'Pro card must display R299');
        assert.ok(proCard?.textContent?.includes('/mo'), 'Pro card must display /mo');

        assert.ok(teamCard?.textContent?.includes('Team'), 'Team card must render');
        assert.ok(teamCard?.textContent?.includes('R660'), 'Team card must display R660');
        assert.ok(teamCard?.textContent?.includes('/mo'), 'Team card must display /mo');

        assert.ok(enterpriseCard?.textContent?.includes('Enterprise'), 'Enterprise card must render');
        assert.ok(enterpriseCard?.textContent?.includes('R1,990'), 'Enterprise card must display R1,990');
        assert.ok(enterpriseCard?.textContent?.includes('/mo'), 'Enterprise card must display /mo');

        // Verify watchlist quotas & automated CoCT alert merchandising
        assert.strictEqual(plans[0].maxWatchlists, 1);
        assert.strictEqual(plans[0].monitorCadence, 'weekly_preview');
        assert.strictEqual(plans[1].maxWatchlists, 10);
        assert.strictEqual(plans[1].monitorCadence, 'daily');
        assert.strictEqual(plans[2].maxWatchlists, 50);
        assert.strictEqual(plans[2].monitorCadence, 'daily');
        assert.strictEqual(plans[3].maxWatchlists, null);
        assert.strictEqual(plans[3].monitorCadence, 'daily');

        assert.ok(
          freeCard?.textContent?.includes('1 spatial watchlist'),
          'Pilot (Free) card must highlight 1 spatial watchlist preview limit'
        );
        assert.ok(
          proCard?.textContent?.includes('daily CoCT building-plan, HPOZ & zoning alerts'),
          'Pro card must highlight daily CoCT building-plan, HPOZ & zoning alerts'
        );
        assert.ok(
          teamCard?.textContent?.includes('50 watchlists with daily CoCT building-plan, HPOZ & zoning alerts'),
          'Team card must highlight 50 watchlists with daily CoCT alerts'
        );
        assert.ok(
          enterpriseCard?.textContent?.includes('Unlimited watchlists with daily CoCT building-plan, HPOZ & zoning alerts'),
          'Enterprise card must highlight unlimited watchlists with daily CoCT alerts'
        );

        // Public /street-alerts preview link is surfaced from PricingSection
        const streetAlertsLink = container.querySelector('a[href="/street-alerts"]');
        assert.ok(streetAlertsLink, 'PricingSection must link to /street-alerts for anonymous visitors');

        // Paid plans include ?plan=<tier>; free pilot stays on bare /sign-up
        const expectedGuestHrefs: Record<string, string> = {
          free: '/sign-up',
          pro: '/sign-up?plan=pro',
          team: '/sign-up?plan=team',
          enterprise: '/sign-up?plan=enterprise',
        };
        for (const [planId, expectedHref] of Object.entries(expectedGuestHrefs)) {
          const link = container.querySelector(
            `[data-testid="plan-card-${planId}"] a[href]`
          ) as HTMLAnchorElement | null;
          assert.ok(link, `plan-card-${planId} must render a link CTA`);
          assert.strictEqual(
            link.getAttribute('href'),
            expectedHref,
            `logged-out ${planId} CTA must route to ${expectedHref}`
          );
        }
      }
    );
  });

  it('routes subscription card CTAs to /app/settings?tab=billing&plan=<tier> for billing admins on paid tiers', async () => {
    const fakeAdminUser = { uid: 'admin-1', email: 'admin@firm.co.za' } as unknown as User;
    await withPricingDom(
      {
        authOverride: {
          user: fakeAdminUser,
          role: 'tenant_admin',
          hasPermission: (perm: string) => perm === 'manage_billing',
        },
      },
      async ({ container }) => {
        const expectedAdminHrefs: Record<string, string> = {
          free: '/app/settings?tab=billing',
          pro: '/app/settings?tab=billing&plan=pro',
          team: '/app/settings?tab=billing&plan=team',
          enterprise: '/app/settings?tab=billing&plan=enterprise',
        };
        for (const [planId, expectedHref] of Object.entries(expectedAdminHrefs)) {
          const link = container.querySelector(
            `[data-testid="plan-card-${planId}"] a[href]`
          ) as HTMLAnchorElement | null;
          assert.ok(link, `plan-card-${planId} must render a link CTA`);
          assert.strictEqual(
            link.getAttribute('href'),
            expectedHref,
            `billing admin ${planId} CTA must route to ${expectedHref}`
          );
        }
      }
    );
  });
});
