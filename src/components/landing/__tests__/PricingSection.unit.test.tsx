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

        // All 4 subscription CTA links route logged-out visitors to /sign-up
        const planLinks = Array.from(
          container.querySelectorAll('[data-testid="zar-plan-grid"] a[href]')
        ) as HTMLAnchorElement[];
        assert.strictEqual(planLinks.length, 4, 'all four ZAR plan cards must render a link CTA');
        for (const link of planLinks) {
          assert.strictEqual(
            link.getAttribute('href'),
            '/sign-up',
            'logged-out subscription card CTA must route to /sign-up'
          );
        }
      }
    );
  });

  it('routes subscription card CTAs to /app/settings?tab=billing for billing admins', async () => {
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
        const planLinks = Array.from(
          container.querySelectorAll('[data-testid="zar-plan-grid"] a[href]')
        ) as HTMLAnchorElement[];
        assert.strictEqual(planLinks.length, 4, 'all four ZAR plan cards must render a link CTA');
        for (const link of planLinks) {
          assert.strictEqual(
            link.getAttribute('href'),
            '/app/settings?tab=billing',
            'billing admin subscription card CTA must route to /app/settings?tab=billing'
          );
        }
      }
    );
  });

  it('toggles to Annual billing showing 2-months-free prices and renders all three prepaid credit packs', async () => {
    await withPricingDom(
      { authOverride: { user: null, role: null } },
      async ({ container }) => {
        const annualToggle = container.querySelector(
          '[data-testid="pricing-toggle-annual"]'
        ) as HTMLButtonElement | null;
        assert.ok(annualToggle, 'Annual billing toggle button must render');

        await act(async () => {
          annualToggle.click();
        });

        const proCard = container.querySelector('[data-testid="plan-card-pro"]');
        const teamCard = container.querySelector('[data-testid="plan-card-team"]');
        const enterpriseCard = container.querySelector('[data-testid="plan-card-enterprise"]');

        assert.ok(proCard?.textContent?.includes('R2,990'), 'Pro annual price R2,990 must display');
        assert.ok(proCard?.textContent?.includes('/yr'), 'Pro annual interval /yr must display');
        assert.ok(teamCard?.textContent?.includes('R6,600'), 'Team annual price R6,600 must display');
        assert.ok(enterpriseCard?.textContent?.includes('R19,900'), 'Enterprise annual price R19,900 must display');

        // All 3 prepaid dossier credit packs render outside zar-plan-grid
        const pack5 = container.querySelector('[data-testid="pricing-pack-card-pack_5"]');
        const pack10 = container.querySelector('[data-testid="pricing-pack-card-pack_10"]');
        const pack25 = container.querySelector('[data-testid="pricing-pack-card-pack_25"]');
        assert.ok(pack5?.textContent?.includes('R846'), '5-pack must display R846');
        assert.ok(pack10?.textContent?.includes('R1,592'), '10-pack must display R1,592');
        assert.ok(pack25?.textContent?.includes('R3,483'), '25-pack must display R3,483');
        assert.ok(
          container.querySelector('[data-testid="pricing-promo-referral-banner"]'),
          'Referral & promo callout banner must render'
        );
      }
    );
  });
});
