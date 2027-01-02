/**
 * ============================================================
 * FILE: src/pages/__tests__/EpcScreenerPage.unit.test.ts
 * PURPOSE:
 *   Unit and interactive DOM tests for the public /epc-screener route
 *   (EpcScreenerPage), epcScreenerUrl utilities, PublicParcelContext
 *   cross-route handoff, EPC_COMPLIANCE_PACK commercial SKU, and
 *   compliance flag guardrails.
 *
 * RESPONSIBILITIES:
 *   - Verify compliance flags remain false (COCT_COMMERCIAL_CLEARANCE_APPROVED,
 *     WD_STAT_01_NO_PI_CLEARED, ANNEXURE6_FIXED_UTILITIES_VERIFIED)
 *   - Verify SSR renders compliance-deadline hero, DMRE GN 700 thresholds,
 *     EPC_ADVISORY_DISCLAIMER, getPopiaWarrantyNotice(), and DOSSIER_TIERS pricing
 *   - Verify URL query prefill (erf, suburb, occupancy, ownership, nfa, kwh)
 *     and zone4_occupancy_benchmark fallback when kWh is omitted
 *   - Verify PublicParcelContext preserves non-PII parcel identity across
 *     /epc-screener, /rates, /hospitality-screener, and /app/map
 *   - Verify live erf lookup, 409 suburb disambiguation, and lazy
 *     CommercialSnapshotCheckoutModal handoff for EPC_COMPLIANCE_PACK
 *   - Verify PaymentGatewayService pricing/coverage/checkout and
 *     CommercialOrderService transaction parsing for EPC_COMPLIANCE_PACK
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for /epc-screener and EPC_COMPLIANCE_PACK SKU.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/server, react-router, jsdom
 *   - @/pages/EpcScreenerPage
 *   - @/utils/epcScreenerUrl
 *   - @/contexts/PublicParcelContext
 *   - @/config/complianceFlags
 *   - @/components/commercial/DossierTierComparisonTable
 *   - @/services/permitwise/epcComplianceScreener
 *   - @/services/commercial/PaymentGatewayService
 *   - @/services/commercial/CommercialOrderService
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial test suite for /epc-screener and EPC_COMPLIANCE_PACK.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import {
  ANNEXURE6_FIXED_UTILITIES_VERIFIED,
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
  WD_STAT_01_NO_PI_CLEARED,
} from '@/config/complianceFlags';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { EPC_ADVISORY_DISCLAIMER } from '@/services/permitwise/epcComplianceScreener';
import { EPC_ADVISORY_DISCLAIMER as LEAF_EPC_ADVISORY_DISCLAIMER } from '@/services/permitwise/epcAdvisoryDisclaimer';
import {
  buildEpcScreenerPath,
  parseEpcOccupancy,
  parseEpcOwnership,
  parseEpcPositiveNumber,
} from '@/utils/epcScreenerUrl';
import {
  PublicParcelProvider,
  createPublicParcelLinkBuilders,
} from '@/contexts/PublicParcelContext';
import {
  PaymentGatewayService,
  doesProfileCover,
} from '@/services/commercial/PaymentGatewayService';
import { findUserPaidOrders } from '@/services/commercial/CommercialOrderService';

type EpcScreenerPageComponent = typeof import('@/pages/EpcScreenerPage')['EpcScreenerPage'];
let cachedEpcScreenerPage: EpcScreenerPageComponent | null = null;

async function loadEpcScreenerPage(): Promise<EpcScreenerPageComponent> {
  if (cachedEpcScreenerPage) {
    return cachedEpcScreenerPage;
  }
  if (typeof globalThis.document === 'undefined') {
    const { restore } = setupJsdom('http://localhost/epc-screener');
    try {
      const mod = await import('@/pages/EpcScreenerPage');
      cachedEpcScreenerPage = mod.EpcScreenerPage;
      return cachedEpcScreenerPage;
    } finally {
      restore();
    }
  }
  const mod = await import('@/pages/EpcScreenerPage');
  cachedEpcScreenerPage = mod.EpcScreenerPage;
  return cachedEpcScreenerPage;
}

function setupJsdom(url: string) {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url,
    pretendToBeVisual: true,
  });
  const g = globalThis as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'Node',
    'Element',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLFormElement',
    'HTMLButtonElement',
    'SVGElement',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
    'fetch',
  ] as const;

  const saved = new Map<string, PropertyDescriptor | undefined>();
  for (const key of keys) {
    saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }
  const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });

  return {
    dom,
    restore: () => {
      for (const [key, desc] of saved.entries()) {
        if (desc) {
          Object.defineProperty(globalThis, key, desc);
        } else {
          delete g[key];
        }
      }
      if (prevNavigator) {
        Object.defineProperty(globalThis, 'navigator', prevNavigator);
      }
      dom.window.close();
    },
  };
}

function setNativeInputValue(dom: JSDOM, el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(el, value);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
  el.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
}

describe('EpcScreenerPage & EPC_COMPLIANCE_PACK SKU Suite', () => {
  it('keeps statutory and commercial clearance compliance flags strictly false', () => {
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);
    assert.strictEqual(WD_STAT_01_NO_PI_CLEARED, false);
    assert.strictEqual(ANNEXURE6_FIXED_UTILITIES_VERIFIED, false);
  });

  it('parses and builds non-PII /epc-screener URL parameters deterministically', () => {
    assert.strictEqual(parseEpcOccupancy('a3'), 'A3');
    assert.strictEqual(parseEpcOccupancy('INVALID'), null);
    assert.strictEqual(parseEpcOwnership('PUBLIC'), 'public');
    assert.strictEqual(parseEpcOwnership('private'), 'private');
    assert.strictEqual(parseEpcOwnership('other'), null);
    assert.strictEqual(parseEpcPositiveNumber('2500'), 2500);
    assert.strictEqual(parseEpcPositiveNumber('-100'), null);

    const path = buildEpcScreenerPath({
      erf: '104958',
      suburb: 'Claremont',
      occupancy: 'A3',
      ownership: 'public',
      nfa: 1500,
      kwh: 280000,
    });
    assert.strictEqual(
      path,
      '/epc-screener?erf=104958&suburb=Claremont&occupancy=A3&ownership=public&nfa=1500&kwh=280000',
    );
  });

  it('renders compliance-deadline hero, DMRE thresholds, disclaimers, POPIA notice, and DOSSIER_TIERS pricing via SSR', async () => {
    const EpcScreenerPage = await loadEpcScreenerPage();
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/epc-screener'] },
        React.createElement(PublicParcelProvider, null, React.createElement(EpcScreenerPage)),
      ),
    );

    assert.ok(html.includes('DMRE GN 700'), 'Hero must highlight DMRE GN 700');
    assert.ok(html.includes('SANEDI'), 'Hero must highlight SANEDI obligations');
    assert.ok(html.includes('SANS 10400-XA'), 'Hero must highlight SANS 10400-XA solar offset');
    assert.ok(html.includes('20%'), 'Hero must highlight EDGE 20% readiness');
    assert.equal(
      LEAF_EPC_ADVISORY_DISCLAIMER,
      EPC_ADVISORY_DISCLAIMER,
      'Zero-dependency epcAdvisoryDisclaimer must stay byte-identical to epcComplianceScreener.EPC_ADVISORY_DISCLAIMER',
    );
    assert.ok(html.includes(EPC_ADVISORY_DISCLAIMER), 'Must render EPC_ADVISORY_DISCLAIMER prominently');
    assert.ok(html.includes(getPopiaWarrantyNotice()), 'Must render getPopiaWarrantyNotice()');
    assert.ok(
      html.includes(`R${DOSSIER_TIERS.EPC_COMPLIANCE_PACK.priceZar}`),
      'Must render authoritative EPC_COMPLIANCE_PACK price from DOSSIER_TIERS',
    );
    assert.ok(
      html.includes(`R${DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar}`),
      'Must render Tier 2 bundle upsell price from DOSSIER_TIERS',
    );
    assert.ok(
      html.includes('Zone 4 Occupancy Benchmark'),
      'Guest screening without kWh must use zone4_occupancy_benchmark fallback',
    );
    assert.ok(
      !html.includes('cct-odp-suburb-billing-electricity'),
      'Public EPC screener must not leak CoCT ODP suburb billing telemetry',
    );
  });

  it('prefills deterministic EPC scenario from URL query params and preserves PublicParcelContext links', async () => {
    const EpcScreenerPage = await loadEpcScreenerPage();
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        {
          initialEntries: [
            '/epc-screener?erf=104958&suburb=Claremont&occupancy=A3&ownership=public&nfa=1500&kwh=240000',
          ],
        },
        React.createElement(PublicParcelProvider, null, React.createElement(EpcScreenerPage)),
      ),
    );

    assert.ok(html.includes('Mandatory EPC Display Triggered'), 'Public 1,500 m² building must trigger mandatory EPC');
    assert.ok(html.includes('User-Supplied Annual kWh'), 'Explicit kWh param must mark user_input provenance');
    assert.ok(html.includes('/rates?'), 'Must render cross-route link to /rates');
    assert.ok(html.includes('/hospitality-screener?'), 'Must render cross-route link to /hospitality-screener');
    assert.ok(html.includes('/app/map?'), 'Must render cross-route link to /app/map');

    const builders = createPublicParcelLinkBuilders({
      erf: '104958',
      suburb: 'Claremont',
      sg26: 'C016000000000010495800000',
      zoning: 'GB1',
      extentM2: 1800,
      valuationZar: 12000000,
    });
    assert.strictEqual(builders.buildEpcScreenerLink(), '/epc-screener?erf=104958&suburb=Claremont');
  });

  it('handles 409 suburb disambiguation, live erf lookup, PublicParcelContext persistence, and lazy EPC checkout modal', async () => {
    const { dom, restore } = setupJsdom('http://localhost/epc-screener');
    const EpcScreenerPage = await loadEpcScreenerPage();
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    let lookupCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/commercial/lookup/erf')) {
        lookupCalls += 1;
        if (!url.includes('suburb=Claremont')) {
          return new Response(
            JSON.stringify({
              error: 'Ambiguous erf number across multiple suburbs',
              suburbs: ['Claremont', 'Sea Point'],
            }),
            { status: 409, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify({
            parcel: {
              erfNumber: '104958',
              suburb: 'Claremont',
              sg26: 'C016000000000010495800000',
              zoning: 'GB5',
              extentM2: 1600,
              address: 'Erf 104958, Claremont',
              coordinates: [18.465, -33.981],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/epc-screener'] },
            React.createElement(PublicParcelProvider, null, React.createElement(EpcScreenerPage)),
          ),
        );
      });

      const erfInput = container.querySelector('#epc-erf-input') as HTMLInputElement;
      assert.ok(erfInput, 'Erf input must exist');
      await act(async () => {
        setNativeInputValue(dom, erfInput, '104958');
      });

      const lookupForm = erfInput.closest('form')!;
      await act(async () => {
        lookupForm.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.strictEqual(lookupCalls, 1);
      const claremontBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (b) => b.textContent?.trim() === 'Claremont',
      );
      assert.ok(claremontBtn, '409 disambiguation must render Claremont suburb button');

      await act(async () => {
        claremontBtn.click();
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.strictEqual(lookupCalls, 2);
      assert.ok(
        container.textContent?.includes('Active Parcel: Erf 104958, Claremont'),
        'Resolved parcel banner must display active erf and suburb',
      );

      // Verify PublicParcelContext wrote non-PII parcel identity to sessionStorage
      const storedRaw = dom.window.sessionStorage.getItem('capewise:public-parcel-context:v1');
      assert.ok(storedRaw, 'PublicParcelContext must persist non-PII parcel identity');
      const stored = JSON.parse(storedRaw);
      assert.strictEqual(stored.erf, '104958');
      assert.strictEqual(stored.suburb, 'Claremont');

      // Open lazy-loaded CommercialSnapshotCheckoutModal for EPC_COMPLIANCE_PACK
      const orderBtn = container.querySelector('[data-testid="epc-order-pack-cta"]') as HTMLButtonElement;
      assert.ok(orderBtn, 'Order EPC Pack CTA must exist');
      await act(async () => {
        orderBtn.click();
      });

      let dialog = dom.window.document.querySelector('[role="dialog"]');
      const deadline = Date.now() + 5000;
      while (!dialog && Date.now() < deadline) {
        await act(async () => {
          await new Promise((r) => setTimeout(r, 25));
        });
        dialog = dom.window.document.querySelector('[role="dialog"]');
      }

      assert.ok(dialog, 'Lazy CommercialSnapshotCheckoutModal dialog must open');
      const dialogText = dialog.textContent || '';
      assert.ok(
        dialogText.includes(DOSSIER_TIERS.EPC_COMPLIANCE_PACK.title) ||
          dialogText.includes(DOSSIER_TIERS.EPC_COMPLIANCE_PACK.shortLabel),
        'Checkout modal must display EPC_COMPLIANCE_PACK SKU from DOSSIER_TIERS',
      );
      assert.ok(
        dialogText.includes(EPC_ADVISORY_DISCLAIMER),
        'Checkout modal must display EPC_ADVISORY_DISCLAIMER when EPC_COMPLIANCE_PACK is selected',
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });

  it('supports EPC_COMPLIANCE_PACK in PaymentGatewayService and CommercialOrderService', async () => {
    assert.strictEqual(doesProfileCover('EPC_COMPLIANCE_PACK', 'EPC_COMPLIANCE_PACK'), true);
    assert.strictEqual(doesProfileCover('EPC_COMPLIANCE_PACK', 'TIER_1_FACTUAL'), false);
    assert.strictEqual(doesProfileCover('TIER_2_FEASIBILITY', 'EPC_COMPLIANCE_PACK'), false);

    const createdSessions: Array<Record<string, unknown>> = [];
    const gateway = new PaymentGatewayService({
      secretKey: 'unit-test-secret-key-at-least-32-chars!!',
      db: null,
      provider: {
        name: 'mock',
        createSession: async (params) => {
          createdSessions.push(params as unknown as Record<string, unknown>);
          return {
            sessionId: 'sess_epc_001',
            checkoutUrl: 'https://checkout.example.test/sess_epc_001',
          };
        },
        verifyWebhook: async () => true,
      },
    });

    assert.deepStrictEqual(gateway.calculatePriceZar('EPC_COMPLIANCE_PACK'), {
      amountZar: DOSSIER_TIERS.EPC_COMPLIANCE_PACK.priceZar,
      isUpgrade: false,
    });

    const session = await gateway.createCheckoutSession({
      profile: 'EPC_COMPLIANCE_PACK',
      erfNumber: '104958',
      suburb: 'Claremont',
      buyerEmail: 'landlord@example.co.za',
      returnUrl: 'https://capewise.app/commercial/success',
      cancelUrl: 'https://capewise.app/commercial/cancel',
    });
    assert.strictEqual(session.profile, 'EPC_COMPLIANCE_PACK');
    assert.strictEqual(session.amountZar, 399);
    assert.strictEqual(createdSessions.length, 1);
    assert.ok(String(createdSessions[0].itemName).includes('EPC Compliance Pack'));

    // Verify CommercialOrderService preserves EPC_COMPLIANCE_PACK when parsing PAID orders
    const mockDb = {
      collection: () => ({
        where: () => ({
          get: async () => ({
            empty: false,
            docs: [
              {
                id: 'ord_epc_1',
                data: () => ({
                  status: 'PAID',
                  sealId: 'seal-epc-001',
                  shortCode: 'CW-EPC001',
                  profile: 'EPC_COMPLIANCE_PACK',
                  amountZar: 399,
                  erfNumber: '104958',
                  suburb: 'Claremont',
                  buyerEmail: 'landlord@example.co.za',
                  uid: 'uid-1',
                  paidAt: '2027-01-01T10:00:00.000Z',
                }),
              },
            ],
          }),
        }),
      }),
    };

    const orders = await findUserPaidOrders(mockDb, {
      uid: 'uid-1',
      verifiedEmail: 'landlord@example.co.za',
    });
    assert.strictEqual(orders.length, 1);
    assert.strictEqual(orders[0].profile, 'EPC_COMPLIANCE_PACK');
    assert.strictEqual(orders[0].amountZar, 399);
  });
});
