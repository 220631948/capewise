/**
 * ============================================================
 * FILE: src/components/auth/__tests__/BillingOfferContextBanner.unit.test.tsx
 * PURPOSE:
 *   Unit tests for resolveAuthBillingOffer and BillingOfferContextBanner
 *   verifying plan/cycle and credit-pack resolution, invalid param rejection,
 *   and compact dark-card banner rendering for SignUpPage and SignInPage.
 *
 * RESPONSIBILITIES:
 *   - Verify resolveAuthBillingOffer maps valid paid plans (+ monthly/annual
 *     cycle) and prepaid credit packs against planCatalog.ts
 *   - Verify invalid, free, standalone-cycle, and injected query values return null
 *   - Verify BillingOfferContextBanner renders the offer name, ZAR price, and
 *     billing cadence in JSDOM and renders nothing for invalid queries
 *
 * ARCHITECTURE ROLE:
 *   Unit test run via tsx --test.
 *
 * KEY ELEMENTS:
 *   - resolveAuthBillingOffer
 *   - BillingOfferContextBanner
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/auth/BillingOfferContextBanner
 *
 * DATA FLOW:
 *   Input: URL query strings representing pricing CTA handoffs
 *   Output: TAP assertions on resolved offers and rendered DOM
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created unit tests for auth billing offer context banner.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  BillingOfferContextBanner,
  resolveAuthBillingOffer,
} from '@/components/auth/BillingOfferContextBanner';

async function renderBanner(search: string | null | undefined): Promise<{
  html: string;
  bannerText: string | null;
  offerKind: string | null;
  offerId: string | null;
}> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(React.createElement(BillingOfferContextBanner, { search }));
    });
    const banner = container.querySelector('[data-testid="auth-billing-offer-banner"]');
    return {
      html: container.innerHTML,
      bannerText: banner?.textContent ?? null,
      offerKind: banner?.getAttribute('data-offer-kind') ?? null,
      offerId: banner?.getAttribute('data-offer-id') ?? null,
    };
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('resolveAuthBillingOffer', () => {
  it('resolves annual and monthly paid plans from planCatalog', () => {
    const annualPro = resolveAuthBillingOffer('?plan=pro&cycle=annual');
    assert.ok(annualPro);
    assert.equal(annualPro.kind, 'plan');
    assert.equal(annualPro.id, 'pro');
    assert.equal(annualPro.cycle, 'annual');
    assert.equal(annualPro.name, 'Pro Plan');
    assert.match(annualPro.priceLabel, /R\s?2[,\s\u00a0]691\/yr/);
    assert.match(annualPro.cadenceLabel, /Billed annually/i);

    const monthlyTeam = resolveAuthBillingOffer('?plan=TEAM');
    assert.ok(monthlyTeam);
    assert.equal(monthlyTeam.kind, 'plan');
    assert.equal(monthlyTeam.id, 'team');
    assert.equal(monthlyTeam.cycle, 'monthly');
    assert.equal(monthlyTeam.name, 'Team Plan');
    assert.match(monthlyTeam.priceLabel, /R\s?660\/mo/);
    assert.match(monthlyTeam.cadenceLabel, /Billed monthly/i);
  });

  it('resolves prepaid credit packs from planCatalog', () => {
    const pack15 = resolveAuthBillingOffer('?pack=pack_15');
    assert.ok(pack15);
    assert.equal(pack15.kind, 'pack');
    assert.equal(pack15.id, 'pack_15');
    assert.equal(pack15.credits, 15);
    assert.equal(pack15.name, 'Sprint 15-Pack');
    assert.match(pack15.priceLabel, /R\s?1[,\s\u00a0]185/);
    assert.match(pack15.cadenceLabel, /15 prepaid credits/i);

    const pack50 = resolveAuthBillingOffer('?pack=PACK_50');
    assert.ok(pack50);
    assert.equal(pack50.kind, 'pack');
    assert.equal(pack50.id, 'pack_50');
    assert.equal(pack50.name, 'Portfolio 50-Pack');
    assert.match(pack50.priceLabel, /R\s?2[,\s\u00a0]950/);
  });

  it('rejects free, unknown, standalone-cycle, or injected parameters', () => {
    assert.equal(resolveAuthBillingOffer('?plan=free'), null);
    assert.equal(resolveAuthBillingOffer('?plan=free&cycle=annual'), null);
    assert.equal(resolveAuthBillingOffer('?plan=unknown'), null);
    assert.equal(resolveAuthBillingOffer('?pack=pack_99'), null);
    assert.equal(resolveAuthBillingOffer('?pack=//evil.com'), null);
    assert.equal(resolveAuthBillingOffer('?cycle=annual'), null);
    assert.equal(resolveAuthBillingOffer(''), null);
    assert.equal(resolveAuthBillingOffer(null), null);
    assert.equal(resolveAuthBillingOffer(undefined), null);
  });
});

describe('BillingOfferContextBanner rendering', () => {
  it('renders credit pack name, ZAR price, and cadence for ?pack=pack_15', async () => {
    const result = await renderBanner('?pack=pack_15');
    assert.equal(result.offerKind, 'pack');
    assert.equal(result.offerId, 'pack_15');
    assert.ok(result.bannerText);
    assert.match(result.bannerText, /Sprint 15-Pack/);
    assert.match(result.bannerText, /R\s?1[,\s\u00a0]185/);
    assert.match(result.bannerText, /15 prepaid credits/i);
  });

  it('renders annual plan name, ZAR price, and cadence for ?plan=pro&cycle=annual', async () => {
    const result = await renderBanner('?plan=pro&cycle=annual');
    assert.equal(result.offerKind, 'plan');
    assert.equal(result.offerId, 'pro');
    assert.ok(result.bannerText);
    assert.match(result.bannerText, /Pro Plan/);
    assert.match(result.bannerText, /R\s?2[,\s\u00a0]691\/yr/);
    assert.match(result.bannerText, /Billed annually/i);
  });

  it('renders nothing for invalid or empty query strings', async () => {
    const invalid = await renderBanner('?plan=free&pack=bogus');
    assert.equal(invalid.bannerText, null);
    assert.equal(invalid.html, '');
  });
});
