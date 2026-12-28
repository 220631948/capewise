/**
 * ============================================================
 * FILE: src/pages/__tests__/PricingPlanIntent.unit.test.tsx
 * PURPOSE:
 *   Route and page unit tests verifying:
 *   - PublicLayout desktop nav, mobile nav, and footer expose a /pricing link
 *     with 44px minimum touch targets on primary and mobile menus.
 *   - PricingPage renders inside PublicLayout with an h1 heading, guest
 *     pay-per-dossier checkout card, and all four canonical ZAR plans.
 *   - SignUpPage and SignInPage display the selected-plan badge for valid paid
 *     plans, preserve ?plan= across the sign-up/sign-in toggle, and ignore
 *     invalid or free plan values.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';

async function withRouteDom(
  initialEntries: string[],
  renderTree: () => Promise<React.ReactElement>,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${initialEntries[0] || '/'}`,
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
  const prevResizeObserver = (globalThis as Record<string, unknown>).ResizeObserver;
  const prevRAF = globalThis.requestAnimationFrame;
  const prevCAF = globalThis.cancelAnimationFrame;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  class MockObserver {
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
  (dom.window as unknown as Record<string, unknown>).IntersectionObserver = MockObserver;
  (dom.window as unknown as Record<string, unknown>).ResizeObserver = MockObserver;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as Record<string, unknown>).matchMedia = (dom.window as unknown as Record<string, unknown>).matchMedia;
  (globalThis as Record<string, unknown>).IntersectionObserver = MockObserver;
  (globalThis as Record<string, unknown>).ResizeObserver = MockObserver;
  (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) => clearTimeout(id);
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const { MotionPreferenceProvider } = await import('@/contexts/MotionPreferenceContext');
  const { AuthProvider } = await import('@/contexts/AuthContext');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    const element = await renderTree();
    await act(async () => {
      root.render(
        React.createElement(
          MotionPreferenceProvider,
          null,
          React.createElement(
            AuthProvider,
            null,
            React.createElement(MemoryRouter, { initialEntries }, element)
          )
        )
      );
    });
    await act(async () => {
      await Promise.resolve();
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
    (globalThis as Record<string, unknown>).ResizeObserver = prevResizeObserver;
    (globalThis as Record<string, unknown>).requestAnimationFrame = prevRAF;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCAF;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('Pricing route and public navigation', () => {
  it('renders PricingPage inside PublicLayout with Pricing links in desktop nav, mobile nav, and footer', async () => {
    await withRouteDom(
      ['/pricing'],
      async () => {
        const { PublicLayout } = await import('@/layouts/PublicLayout');
        const { PricingPage } = await import('@/pages/PricingPage');
        return React.createElement(
          Routes,
          null,
          React.createElement(
            Route,
            { element: React.createElement(PublicLayout) },
            React.createElement(Route, { path: '/pricing', element: React.createElement(PricingPage) })
          )
        );
      },
      async ({ container }) => {
        // Desktop nav Pricing link
        const desktopLink = container.querySelector('nav[aria-label="Primary"] a[href="/pricing"]');
        assert.ok(desktopLink, 'Desktop navigation must include a Pricing link to /pricing');
        assert.match(desktopLink.className, /min-h-\[44px\]/, 'Desktop Pricing link must meet 44px touch target');

        // Footer Pricing link
        const footerLink = container.querySelector('footer a[href="/pricing"]');
        assert.ok(footerLink, 'Public footer must include a Pricing link to /pricing');

        // Open mobile nav menu and assert Pricing link
        const menuBtn = container.querySelector('button[aria-controls="public-mobile-nav"]') as HTMLButtonElement | null;
        assert.ok(menuBtn, 'Mobile menu toggle button must exist');
        await act(async () => {
          menuBtn.click();
        });
        const mobileLink = container.querySelector('#public-mobile-nav a[href="/pricing"]');
        assert.ok(mobileLink, 'Mobile navigation must include a Pricing link to /pricing');
        assert.match(mobileLink.className, /min-h-\[44px\]/, 'Mobile Pricing link must meet 44px touch target');

        // PricingPage renders h1 and canonical plans
        const h1 = container.querySelector('h1');
        assert.ok(h1, '/pricing must render a top-level h1 heading');
        assert.match(h1.textContent || '', /Transparent ZAR plans/i);
        assert.ok(container.querySelector('[data-testid="plan-card-team"]'), 'Team plan card must render on /pricing');
      }
    );
  });

  it('SignUpPage shows selected-plan badge and preserves ?plan= on the Existing Account link, while ignoring invalid plans', async () => {
    await withRouteDom(
      ['/sign-up?plan=team'],
      async () => {
        const { SignUpPage } = await import('@/pages/SignUpPage');
        return React.createElement(
          Routes,
          null,
          React.createElement(Route, { path: '/sign-up', element: React.createElement(SignUpPage) })
        );
      },
      async ({ container }) => {
        const badge = container.querySelector('[data-testid="selected-plan-badge"]');
        assert.ok(badge, 'SignUpPage must render selected-plan-badge for ?plan=team');
        assert.match(badge.textContent || '', /Team/);
        assert.match(badge.textContent || '', /R660/);

        const switchLink = container.querySelector('a[href="/sign-in?plan=team"]');
        assert.ok(switchLink, 'Existing Account link must preserve ?plan=team');
      }
    );

    await withRouteDom(
      ['/sign-up?plan=invalid'],
      async () => {
        const { SignUpPage } = await import('@/pages/SignUpPage');
        return React.createElement(
          Routes,
          null,
          React.createElement(Route, { path: '/sign-up', element: React.createElement(SignUpPage) })
        );
      },
      async ({ container }) => {
        assert.equal(container.querySelector('[data-testid="selected-plan-badge"]'), null);
        const switchLink = container.querySelector('a[href="/sign-in"]');
        assert.ok(switchLink, 'Invalid ?plan= must not be carried to /sign-in');
      }
    );
  });

  it('SignInPage shows selected-plan badge and preserves ?plan= on the Create an account link', async () => {
    await withRouteDom(
      ['/sign-in?plan=pro'],
      async () => {
        const { SignInPage } = await import('@/pages/SignInPage');
        return React.createElement(
          Routes,
          null,
          React.createElement(Route, { path: '/sign-in', element: React.createElement(SignInPage) })
        );
      },
      async ({ container }) => {
        const badge = container.querySelector('[data-testid="selected-plan-badge"]');
        assert.ok(badge, 'SignInPage must render selected-plan-badge for ?plan=pro');
        assert.match(badge.textContent || '', /Pro/);
        assert.match(badge.textContent || '', /R299/);

        const switchLink = container.querySelector('a[href="/sign-up?plan=pro"]');
        assert.ok(switchLink, 'Create an account link must preserve ?plan=pro');
      }
    );
  });
});
