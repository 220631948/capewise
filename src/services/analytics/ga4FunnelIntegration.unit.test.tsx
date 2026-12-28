/**
 * ============================================================
 * FILE: src/services/analytics/ga4FunnelIntegration.unit.test.tsx
 * PURPOSE:
 *   Client funnel integration tests verifying emit() and
 *   emitParcelEvent() fire at self-serve conversion milestones
 *   when consent is granted and emit nothing when consent is
 *   unknown or denied.
 *
 * RESPONSIBILITIES:
 *   - Verify guest checkout routing emits signup_handoff only when consented.
 *   - Verify CommercialSuccessPage emits payment_complete and dossier_download
 *     with hashed parcel_hash + salt_quarter (and zero raw erf numbers) when
 *     consented, and emits nothing when unconsented.
 *
 * ARCHITECTURE ROLE:
 *   Client analytics integration test suite discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom
 *   - react, react-dom/client, react-router (MemoryRouter)
 *   - @/services/analytics/ga4AnalyticsHelper
 *   - @/pages/CommercialSuccessPage
 *   - @/layouts/useCommercialCheckoutRouting
 * ============================================================
 */

import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import {
  ANALYTICS_CONSENT_CACHE_KEY,
  PARCEL_SALT_CACHE_KEY,
} from '@/types/analytics';
import {
  initAnalytics,
  setAnalyticsConsent,
} from '@/services/analytics/ga4AnalyticsHelper';
import {
  COMMERCIAL_CHECKOUT_EVENT,
  useCommercialCheckoutRouting,
} from '@/layouts/useCommercialCheckoutRouting';
import { CommercialSuccessPage } from '@/pages/CommercialSuccessPage';

const originalEnvId = process.env.VITE_GA4_MEASUREMENT_ID;
const originalFetch = globalThis.fetch;

let dom: JSDOM;
let rootContainer: HTMLDivElement;
let gtagCalls: unknown[][] = [];

function setupDom(url = 'http://localhost/commercial/success?ref=ord-123') {
  gtagCalls = [];
  dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url,
  });

  (globalThis as unknown as Record<string, unknown>).window = dom.window;
  (globalThis as unknown as Record<string, unknown>).document = dom.window.document;
  (globalThis as unknown as Record<string, unknown>).localStorage = dom.window.localStorage;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });
  (globalThis as unknown as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as unknown as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as unknown as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as unknown as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  (dom.window as unknown as Record<string, unknown>).gtag = (...args: unknown[]) => {
    gtagCalls.push(args);
  };
  if (!dom.window.URL.createObjectURL) {
    dom.window.URL.createObjectURL = () => 'blob:mock-dossier';
  }
  if (!dom.window.URL.revokeObjectURL) {
    dom.window.URL.revokeObjectURL = () => {};
  }

  rootContainer = dom.window.document.getElementById('root') as HTMLDivElement;
}

function seedQuarterlySalt() {
  const now = new Date();
  const quarter = `${now.getFullYear()}-Q${Math.floor(now.getMonth() / 3) + 1}`;
  dom.window.localStorage.setItem(
    PARCEL_SALT_CACHE_KEY,
    JSON.stringify({
      salt: 'funnel-integration-test-salt',
      quarter,
      validFrom: '2020-01-01T00:00:00.000Z',
      validTo: '2099-12-31T23:59:59.999Z',
      fetchedAt: now.toISOString(),
    }),
  );
  return quarter;
}

function CheckoutRoutingHarness() {
  useCommercialCheckoutRouting(() => {}, {
    isAuthenticated: false,
    canManageBilling: false,
  });
  return null;
}

describe('GA4 Funnel Integration', () => {
  beforeEach(() => {
    setupDom();
    process.env.VITE_GA4_MEASUREMENT_ID = 'G-FUNNELTEST1';
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalEnvId !== undefined) {
      process.env.VITE_GA4_MEASUREMENT_ID = originalEnvId;
    } else {
      delete process.env.VITE_GA4_MEASUREMENT_ID;
    }
    dom?.window.close();
  });

  test('signup_handoff emits on guest checkout redirect only when consent is granted', async () => {
    const { createRoot } = await import('react-dom/client');
    initAnalytics(); // consent unknown (denied by default)

    const root = createRoot(rootContainer);
    await act(async () => {
      root.render(React.createElement(CheckoutRoutingHarness));
    });

    await act(async () => {
      dom.window.dispatchEvent(new dom.window.CustomEvent(COMMERCIAL_CHECKOUT_EVENT));
    });
    assert.equal(
      gtagCalls.filter((call) => call[0] === 'event').length,
      0,
      'no events may fire while consent is unknown',
    );

    setAnalyticsConsent(true);
    await act(async () => {
      dom.window.dispatchEvent(new dom.window.CustomEvent(COMMERCIAL_CHECKOUT_EVENT));
    });

    const signupEvent = gtagCalls.find(
      (call) => call[0] === 'event' && call[1] === 'signup_handoff',
    );
    assert.ok(signupEvent, 'signup_handoff must emit when consent is granted');
    assert.equal((signupEvent[2] as Record<string, unknown>).source, 'commercial_checkout');
    assert.equal((signupEvent[2] as Record<string, unknown>).destination, '/sign-up');

    await act(async () => {
      root.unmount();
    });
  });

  test('CommercialSuccessPage emits hashed payment_complete and dossier_download when consented and nothing when denied', async () => {
    const quarter = seedQuarterlySalt();
    dom.window.localStorage.setItem(ANALYTICS_CONSENT_CACHE_KEY, 'granted');
    initAnalytics();

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/status')) {
        return new Response(
          JSON.stringify({
            status: 'PAID',
            sealId: 'seal-funnel-001',
            shortCode: 'CW-FUNNEL01',
            entitlementToken: 'entitlement-value-for-test',
            downloadUrl: '/api/commercial/artifacts/seal-funnel-001/download?token=entitlement-value-for-test',
            erfNumber: '4821',
            suburb: 'Sea Point',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(new Blob(['%PDF-1.4 mock'], { type: 'application/pdf' }), {
        status: 200,
        headers: { 'Content-Type': 'application/pdf' },
      });
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const root = createRoot(rootContainer);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/commercial/success?ref=ord-123'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/commercial/success',
              element: React.createElement(CommercialSuccessPage),
            }),
          ),
        ),
      );
    });

    // Wait for async hashParcelRefWithQuarter microtasks
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });

    const paymentEvent = gtagCalls.find(
      (call) => call[0] === 'event' && call[1] === 'payment_complete',
    );
    assert.ok(paymentEvent, 'payment_complete must emit when order is PAID and consented');
    const paymentParams = paymentEvent[2] as Record<string, unknown>;
    assert.equal(paymentParams.salt_quarter, quarter);
    assert.equal(typeof paymentParams.parcel_hash, 'string');
    assert.notEqual(paymentParams.parcel_hash, '4821');
    assert.equal(paymentParams.erfNumber, undefined);

    const downloadButton = (
      Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[]
    ).find((btn) => /download.*pdf/i.test(btn.textContent || ''));
    assert.ok(downloadButton, 'Download PDF button should be rendered');

    await act(async () => {
      downloadButton.click();
      await new Promise((resolve) => setTimeout(resolve, 25));
    });

    const downloadEvent = gtagCalls.find(
      (call) => call[0] === 'event' && call[1] === 'dossier_download',
    );
    assert.ok(downloadEvent, 'dossier_download must emit after PDF download succeeds');
    assert.equal((downloadEvent[2] as Record<string, unknown>).salt_quarter, quarter);

    // Revoke consent and verify no further events emit on retry download
    setAnalyticsConsent(false);
    const eventCountBefore = gtagCalls.filter((call) => call[0] === 'event').length;
    await act(async () => {
      downloadButton.click();
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    assert.equal(
      gtagCalls.filter((call) => call[0] === 'event').length,
      eventCountBefore,
      'no events may emit after consent is revoked',
    );

    await act(async () => {
      root.unmount();
    });
  });
});
