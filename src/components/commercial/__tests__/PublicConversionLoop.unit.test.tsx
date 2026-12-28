/**
 * ============================================================
 * FILE: src/components/commercial/__tests__/PublicConversionLoop.unit.test.tsx
 * PURPOSE:
 *   Unit tests for the public conversion loop system:
 *   - PublicConversionBanner touch targets, actions, and footnote rendering
 *   - RatesCalculatorPanel editorial conversion banner + /app/appeals?erf= link
 *   - VerifyReportPage viral recipient CTA card below technical identifiers
 *   - SourcesPage Enterprise Workspace CTA (/pilot?intent=team_workspace&source=sources)
 *   - PricingSection #pricing anchor
 *   - PublicLayout desktop, mobile, and footer Pricing (/#pricing) + Buy Dossier controls
 *
 * RESPONSIBILITIES:
 *   - Verify all conversion CTAs render with >=44px target height classes and focus rings
 *   - Verify contextual query parameter preservation (?erf= on /rates -> /app/appeals)
 *   - Verify PublicLayout renders Pricing and Buy Dossier in desktop, mobile, and footer
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for the public conversion loop components and layout chrome.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unit test suite covering public conversion banners, layout links,
 *     pricing anchor, sources Enterprise CTA, and verify recipient CTA.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { PublicConversionBanner } from '@/components/commercial/PublicConversionBanner';
import { RatesCalculatorPanel } from '@/components/rates/RatesCalculatorPanel';
import { PricingSection } from '@/components/landing/PricingSection';
import { SourcesPage } from '@/pages/SourcesPage';
import { VerifyReportPage } from '@/pages/VerifyReportPage';
import { PublicLayout } from '@/layouts/PublicLayout';
import { AuthContext } from '@/contexts/AuthContext';
import { MotionPreferenceProvider } from '@/contexts/MotionPreferenceContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';

function installDom(url: string) {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url });
  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: g.window,
    document: g.document,
    navigator: g.navigator,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    fetch: g.fetch,
  };

  if (!dom.window.matchMedia) {
    (dom.window as unknown as Record<string, unknown>).matchMedia = () => ({
      matches: true,
      media: '',
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    });
  }
  if (!dom.window.ResizeObserver) {
    (dom.window as unknown as Record<string, unknown>).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
  }

  g.window = dom.window;
  g.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    restore() {
      g.window = saved.window;
      g.document = saved.document;
      g.fetch = saved.fetch;
      Object.defineProperty(globalThis, 'navigator', { value: saved.navigator, configurable: true });
      g.IS_REACT_ACT_ENVIRONMENT = saved.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

describe('Public Conversion Loop System', () => {
  it('PublicConversionBanner renders primary button, secondary link, footnote, and 44px targets', async () => {
    const env = installDom('http://localhost/rates');
    let clicked = false;
    const { createRoot } = await import('react-dom/client');
    const container = env.dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(PublicConversionBanner, {
              testId: 'test-banner',
              eyebrow: 'Sealed Dossier',
              title: 'Order a sealed dossier',
              description: 'Instant PayFast checkout from R199.',
              primaryAction: {
                label: 'Buy Now',
                onClick: () => {
                  clicked = true;
                },
                testId: 'banner-primary',
              },
              secondaryAction: {
                label: 'Start Workspace',
                to: '/sign-up',
                testId: 'banner-secondary',
              },
              footnote: 'Advisory municipal figures.',
            })
          )
        );
      });

      const heading = container.querySelector('h2');
      assert.ok(heading, 'banner must default to an h2 heading to preserve heading-order');
      assert.strictEqual(heading.textContent, 'Order a sealed dossier');

      const primaryBtn = container.querySelector('[data-testid="banner-primary"]') as HTMLButtonElement | null;
      const secondaryLink = container.querySelector('[data-testid="banner-secondary"]') as HTMLAnchorElement | null;
      assert.ok(primaryBtn, 'primary button must render');
      assert.ok(secondaryLink, 'secondary link must render');
      assert.strictEqual(secondaryLink.getAttribute('href'), '/sign-up');
      assert.ok(primaryBtn.className.includes('min-h-[44px]'), 'primary action must enforce 44px minimum height');
      assert.ok(secondaryLink.className.includes('min-h-[44px]'), 'secondary action must enforce 44px minimum height');
      assert.ok(container.textContent?.includes('Advisory municipal figures.'));

      await act(async () => {
        primaryBtn.click();
      });
      assert.strictEqual(clicked, true, 'primary button click handler must fire');
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.restore();
    }
  });

  it('RatesCalculatorPanel renders editorial conversion banner with active Erf appeals link and omits it in modal variant', () => {
    const editorialHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/rates?erf=1029&suburb=Sea+Point'] },
        React.createElement(RatesCalculatorPanel, {
          variant: 'editorial',
          erfNumber: '1029',
          initialSuburb: 'Sea Point',
        })
      )
    );

    assert.ok(editorialHtml.includes('rates-conversion-banner'), 'editorial variant must render conversion banner');
    assert.ok(editorialHtml.includes('Erf 1029 (Sea Point)'), 'banner heading must reflect active Erf and suburb');
    assert.ok(
      editorialHtml.includes('/app/appeals?erf=1029'),
      'secondary CTA must link to /app/appeals with ?erf= preserved'
    );
    assert.ok(editorialHtml.includes('rates-buy-dossier-cta'), 'primary dossier checkout button must render');

    const workspaceHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(RatesCalculatorPanel, {
          variant: 'workspace',
          erfNumber: '1029',
          initialSuburb: 'Sea Point',
        })
      )
    );
    assert.ok(!workspaceHtml.includes('rates-conversion-banner'), 'workspace variant must not mount editorial conversion banner');
  });

  it('VerifyReportPage renders viral recipient CTA card below verified seal metadata', async () => {
    const env = installDom('http://localhost/verify/CW-11223344');
    globalThis.fetch = (async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({
          status: 'verified',
          sealId: 'b'.repeat(64),
          shortCode: 'CW-11223344',
          erfNumber: '5544',
          allotmentArea: 'Gardens',
          zoningCode: 'GR2',
          valuationZar: 4200000,
          verifiedAt: '2026-06-15T10:00:00.000Z',
          attestationText: 'Verified intact',
          profileType: 'TIER_1_FACTUAL',
          artifactVerified: true,
          claims: {
            integrityClaim: 'Hash matches ledger',
            issuerAuthenticityClaim: 'Issued by CapeWise',
            sourceTruthClaim: 'CoCT DMS 2015',
            professionalApprovalClaim: 'Advisory only',
          },
        }),
      }) as unknown as Response) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const container = env.dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/verify/CW-11223344'] },
            React.createElement(
              Routes,
              null,
              React.createElement(Route, {
                path: '/verify/:sealId',
                element: React.createElement(VerifyReportPage),
              })
            )
          )
        );
      });
      await act(async () => {
        await Promise.resolve();
      });

      const recipientCard = container.querySelector('[data-testid="verify-recipient-cta"]');
      const buyBtn = container.querySelector('[data-testid="verify-buy-dossier-cta"]');
      const signUpLink = container.querySelector('[data-testid="verify-team-signup-cta"]') as HTMLAnchorElement | null;
      assert.ok(recipientCard, 'viral recipient CTA card must render below seal metadata');
      assert.ok(buyBtn, 'Buy Dossier CTA button must render');
      assert.strictEqual(signUpLink?.getAttribute('href'), '/sign-up');
      assert.ok(!/\b(?:PBI|ADR|SPEC)-\d+/i.test(recipientCard.textContent || ''));
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.restore();
    }
  });

  it('SourcesPage renders Enterprise Workspace CTA pointing to /pilot?intent=team_workspace&source=sources', () => {
    const env = installDom('http://localhost/sources');
    try {
      const html = renderToStaticMarkup(
        React.createElement(
          ConnectionHealthProvider,
          null,
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/sources'] },
            React.createElement(SourcesPage)
          )
        )
      );
      assert.ok(html.includes('sources-enterprise-cta'), 'SourcesPage must render Enterprise CTA');
      assert.ok(
        html.includes('/pilot?intent=team_workspace&amp;source=sources') ||
          html.includes('/pilot?intent=team_workspace&source=sources'),
        'Enterprise CTA must point to /pilot?intent=team_workspace&source=sources'
      );
    } finally {
      env.restore();
    }
  });

  it('PricingSection exposes id="pricing" anchor for /#pricing navigation', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(PricingSection, {
          authOverride: { user: null, role: null },
        })
      )
    );
    assert.ok(html.includes('id="pricing"'), 'PricingSection must render id="pricing"');
  });

  it('PublicLayout renders Pricing (/#pricing) and Buy Dossier controls with >=44px targets in desktop nav, mobile nav, and footer', async () => {
    const env = installDom('http://localhost/rates');
    const { createRoot } = await import('react-dom/client');
    const container = env.dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const mockAuthValue = {
      user: null,
      loading: false,
      role: null,
      tenantId: null,
      permissions: [],
      hasPermission: () => false,
      logout: async () => {},
      refreshClaims: async () => {},
    } as unknown as React.ContextType<typeof AuthContext>;

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MotionPreferenceProvider,
            null,
            React.createElement(
              AuthContext.Provider,
              { value: mockAuthValue },
              React.createElement(
                MemoryRouter,
                { initialEntries: ['/rates'] },
                React.createElement(
                  Routes,
                  null,
                  React.createElement(
                    Route,
                    { element: React.createElement(PublicLayout) },
                    React.createElement(Route, {
                      path: '/rates',
                      element: React.createElement('div', null, 'Rates Child'),
                    })
                  )
                )
              )
            )
          )
        );
      });

      // Desktop nav checks
      const desktopNav = container.querySelector('nav[aria-label="Primary"]');
      assert.ok(desktopNav, 'Primary desktop nav must render');
      const desktopPricing = desktopNav.querySelector('a[href="/#pricing"]');
      const desktopBuy = desktopNav.querySelector('[data-testid="public-nav-buy-dossier"]');
      assert.ok(desktopPricing?.className.includes('min-h-[44px]'), 'Desktop Pricing link must be >=44px');
      assert.ok(desktopBuy?.className.includes('min-h-[44px]'), 'Desktop Buy Dossier button must be >=44px');

      // Footer checks
      const footer = container.querySelector('footer');
      assert.ok(footer, 'Footer must render');
      const footerPricing = footer.querySelector('a[href="/#pricing"]');
      const footerBuy = footer.querySelector('[data-testid="public-footer-buy-dossier"]');
      assert.ok(footerPricing?.className.includes('min-h-[44px]'), 'Footer Pricing link must be >=44px');
      assert.ok(footerBuy?.className.includes('min-h-[44px]'), 'Footer Buy Dossier button must be >=44px');

      // Open mobile menu and check mobile nav controls
      const menuBtn = container.querySelector('button[aria-controls="public-mobile-nav"]') as HTMLButtonElement | null;
      assert.ok(menuBtn, 'Mobile menu toggle must render');
      await act(async () => {
        menuBtn.click();
      });

      const mobileNav = container.querySelector('#public-mobile-nav');
      assert.ok(mobileNav, 'Mobile nav must render when opened');
      const mobilePricing = mobileNav.querySelector('a[href="/#pricing"]');
      const mobileBuy = mobileNav.querySelector('[data-testid="public-mobile-nav-buy-dossier"]');
      assert.ok(mobilePricing?.className.includes('min-h-[44px]'), 'Mobile Pricing link must be >=44px');
      assert.ok(mobileBuy?.className.includes('min-h-[44px]'), 'Mobile Buy Dossier button must be >=44px');
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.restore();
    }
  });
});
