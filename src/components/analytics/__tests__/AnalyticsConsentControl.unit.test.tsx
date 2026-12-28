/**
 * ============================================================
 * FILE: src/components/analytics/__tests__/AnalyticsConsentControl.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying that public (guest) and standard_user POPIA consent
 *   controls stay denied by default, govern first-party funnel beacons and
 *   optional GA4 forwarding, and stay synchronized across mounted surfaces.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  ANALYTICS_CONSENT_CACHE_KEY,
  FUNNEL_EVENT_ENDPOINT,
} from '@/types/analytics';

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    fetchCalls: Array<{ url: string; init?: RequestInit }>;
    gtagCalls: unknown[][];
  }) => Promise<void>,
  options: { measurementId?: string } = {},
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevFetch = globalThis.fetch;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  const prevEnvId = process.env.VITE_GA4_MEASUREMENT_ID;
  const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const prevElement = (globalThis as Record<string, unknown>).Element;
  const prevNode = (globalThis as Record<string, unknown>).Node;
  const prevEvent = (globalThis as Record<string, unknown>).Event;
  const prevEventTarget = (globalThis as Record<string, unknown>).EventTarget;
  const prevMouseEvent = (globalThis as Record<string, unknown>).MouseEvent;
  const prevHTMLButtonElement = (globalThis as Record<string, unknown>).HTMLButtonElement;
  const prevHTMLFormElement = (globalThis as Record<string, unknown>).HTMLFormElement;
  const prevResizeObserver = (globalThis as Record<string, unknown>).ResizeObserver;

  const fetchCalls: Array<{ url: string; init?: RequestInit }> = [];
  const gtagCalls: unknown[][] = [];

  (dom.window as unknown as Record<string, unknown>).dataLayer = [];
  (dom.window as unknown as Record<string, unknown>).gtag = (...args: unknown[]) => {
    gtagCalls.push(args);
  };

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).EventTarget = dom.window.EventTarget;
  (globalThis as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
  (globalThis as Record<string, unknown>).HTMLButtonElement = dom.window.HTMLButtonElement;
  (globalThis as Record<string, unknown>).HTMLFormElement = dom.window.HTMLFormElement;
  (globalThis as Record<string, unknown>).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    fetchCalls.push({ url: String(input), init });
    return new Response(JSON.stringify({ accepted: true, persisted: true }), {
      status: 202,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  if (options.measurementId) {
    process.env.VITE_GA4_MEASUREMENT_ID = options.measurementId;
  } else {
    delete process.env.VITE_GA4_MEASUREMENT_ID;
  }

  const container = dom.window.document.getElementById('app')!;

  try {
    await fn({ dom, container, fetchCalls, gtagCalls });
  } finally {
    if (prevEnvId !== undefined) {
      process.env.VITE_GA4_MEASUREMENT_ID = prevEnvId;
    } else {
      delete process.env.VITE_GA4_MEASUREMENT_ID;
    }
    globalThis.fetch = prevFetch;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).EventTarget = prevEventTarget;
    (globalThis as Record<string, unknown>).MouseEvent = prevMouseEvent;
    (globalThis as Record<string, unknown>).HTMLButtonElement = prevHTMLButtonElement;
    (globalThis as Record<string, unknown>).HTMLFormElement = prevHTMLFormElement;
    (globalThis as Record<string, unknown>).ResizeObserver = prevResizeObserver;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('AnalyticsConsentControl (public guest + standard_user)', () => {
  it('stays off by default for guests and governs first-party beacons when toggled', async () => {
    await withDom(async ({ container, fetchCalls, gtagCalls }) => {
      const { createRoot } = await import('react-dom/client');
      const { initAnalytics, emitFunnelEvent, getAnalyticsConsent } = await import(
        '@/services/analytics/ga4AnalyticsHelper'
      );
      const { AnalyticsConsentControl } = await import(
        '@/components/analytics/AnalyticsConsentControl'
      );

      initAnalytics();
      assert.equal(getAnalyticsConsent(), 'unknown');

      const root = createRoot(container);
      await act(async () => {
        root.render(
          React.createElement(AnalyticsConsentControl, {
            variant: 'compact',
            surface: 'public',
          }),
        );
      });

      const toggle = container.querySelector('button[aria-pressed]') as HTMLButtonElement;
      assert.ok(toggle, 'public consent toggle must render');
      assert.equal(toggle.getAttribute('aria-pressed'), 'false');

      // Blocked before opt-in
      const blocked = await emitFunnelEvent('funnel_landing_entry', {
        entry_point: 'landing',
      });
      assert.equal(blocked, false);
      assert.equal(fetchCalls.length, 0);
      assert.equal(gtagCalls.length, 0);

      // Guest opts in via public footer control
      await act(async () => {
        toggle.click();
      });
      assert.equal(toggle.getAttribute('aria-pressed'), 'true');
      assert.equal(globalThis.localStorage.getItem(ANALYTICS_CONSENT_CACHE_KEY), 'granted');

      const sent = await emitFunnelEvent('funnel_landing_entry', {
        entry_point: 'landing',
      });
      assert.equal(sent, true);
      assert.equal(fetchCalls.length, 1);
      assert.ok(fetchCalls[0].url.includes(FUNNEL_EVENT_ENDPOINT));
      // Without VITE_GA4_MEASUREMENT_ID, GA4 is not called
      assert.equal(gtagCalls.length, 0);

      await act(async () => {
        root.unmount();
      });
    });
  });

  it('governs both first-party beacons and optional GA4 forwarding for standard_user card control and syncs across controls', async () => {
    await withDom(
      async ({ container, fetchCalls, gtagCalls }) => {
        const { createRoot } = await import('react-dom/client');
        const { initAnalytics, emitFunnelEvent } = await import(
          '@/services/analytics/ga4AnalyticsHelper'
        );
        const { AnalyticsConsentControl } = await import(
          '@/components/analytics/AnalyticsConsentControl'
        );

        initAnalytics();
        const root = createRoot(container);
        await act(async () => {
          root.render(
            React.createElement(
              'div',
              null,
              React.createElement(AnalyticsConsentControl, {
                variant: 'card',
                surface: 'app',
              }),
              React.createElement(AnalyticsConsentControl, {
                variant: 'compact',
                surface: 'public',
              }),
            ),
          );
        });

        const switches = Array.from(
          container.querySelectorAll('button[aria-pressed]'),
        ) as HTMLButtonElement[];
        assert.equal(switches.length, 2);
        assert.equal(switches[0].getAttribute('aria-pressed'), 'false');
        assert.equal(switches[1].getAttribute('aria-pressed'), 'false');

        // Opt in via standard_user ProfilePage card control
        await act(async () => {
          switches[0].click();
        });
        assert.equal(switches[0].getAttribute('aria-pressed'), 'true');
        assert.equal(switches[1].getAttribute('aria-pressed'), 'true');

        const sent = await emitFunnelEvent('funnel_paywall_view', {
          dossier_tier: 'TIER_2_FEASIBILITY',
          surface: 'checkout_modal',
        });
        assert.equal(sent, true);
        assert.equal(fetchCalls.length, 1);
        assert.ok(
          gtagCalls.some(
            (call) =>
              call[0] === 'event' &&
              call[1] === 'funnel_paywall_view' &&
              (call[2] as Record<string, unknown>)?.dossier_tier === 'TIER_2_FEASIBILITY',
          ),
          'optional GA4 forwarding must run when consented and measurement ID is configured',
        );

        // Revoke consent
        await act(async () => {
          switches[0].click();
        });
        assert.equal(switches[0].getAttribute('aria-pressed'), 'false');
        assert.equal(switches[1].getAttribute('aria-pressed'), 'false');

        const afterRevoke = await emitFunnelEvent('funnel_signup_handoff', {
          handoff_source: 'direct',
        });
        assert.equal(afterRevoke, false);
        assert.equal(fetchCalls.length, 1);

        await act(async () => {
          root.unmount();
        });
      },
      { measurementId: 'G-TESTFUNNEL99' },
    );
  });
});
