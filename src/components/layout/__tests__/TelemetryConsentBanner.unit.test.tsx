/**
 * ============================================================
 * FILE: src/components/layout/__tests__/TelemetryConsentBanner.unit.test.tsx
 * PURPOSE:
 *   Unit tests for TelemetryConsentBanner verifying default visibility
 *   when consent is unset, keyboard-accessible controls, Accept/Decline
 *   persistence and dismissal, and synchronization with ga4AnalyticsHelper.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { ANALYTICS_CONSENT_CACHE_KEY } from '@/types/analytics';
import {
  getTelemetryConsent,
  syncTelemetryConsentFromStorage,
} from '@/services/analytics/telemetryConsent';
import { setAnalyticsConsent } from '@/services/analytics/ga4AnalyticsHelper';

async function withBannerDom(
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>,
  initialConsent?: 'granted' | 'denied'
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  const prevHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const prevElement = (globalThis as Record<string, unknown>).Element;
  const prevNode = (globalThis as Record<string, unknown>).Node;
  const prevMouseEvent = (globalThis as Record<string, unknown>).MouseEvent;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  if (initialConsent) {
    dom.window.localStorage.setItem(ANALYTICS_CONSENT_CACHE_KEY, initialConsent);
  }
  syncTelemetryConsentFromStorage();

  const { createRoot } = await import('react-dom/client');
  const { TelemetryConsentBanner } = await import('../TelemetryConsentBanner');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/'] },
          React.createElement(TelemetryConsentBanner)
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
    (globalThis as Record<string, unknown>).localStorage = prevLocalStorage;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).Node = prevNode;
    (globalThis as Record<string, unknown>).MouseEvent = prevMouseEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('TelemetryConsentBanner', () => {
  it('renders a keyboard-accessible region with Accept, Decline, and Privacy Policy link when consent is unknown', async () => {
    await withBannerDom(async ({ container }) => {
      const region = container.querySelector('[data-testid="telemetry-consent-banner"]');
      assert.ok(region, 'banner region should render when consent is unknown');
      assert.strictEqual(region.tagName, 'SECTION');
      assert.strictEqual(
        region.getAttribute('aria-label'),
        'Privacy and telemetry preferences'
      );

      const buttons = Array.from(region.querySelectorAll('button'));
      const labels = buttons.map((b) => b.textContent?.trim());
      assert.deepStrictEqual(labels, ['Decline', 'Accept']);

      const privacyLink = region.querySelector('a[href="/privacy"]');
      assert.ok(privacyLink, 'banner should link to /privacy');
    });
  });

  it('persists granted consent and hides the banner when Accept is clicked', async () => {
    await withBannerDom(async ({ dom, container }) => {
      const acceptBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Accept'
      );
      assert.ok(acceptBtn);

      await act(async () => {
        acceptBtn.click();
      });

      assert.strictEqual(getTelemetryConsent(), 'granted');
      assert.strictEqual(
        dom.window.localStorage.getItem(ANALYTICS_CONSENT_CACHE_KEY),
        'granted'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="telemetry-consent-banner"]'),
        null
      );
    });
  });

  it('persists denied consent and hides the banner when Decline is clicked', async () => {
    await withBannerDom(async ({ dom, container }) => {
      const declineBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Decline'
      );
      assert.ok(declineBtn);

      await act(async () => {
        declineBtn.click();
      });

      assert.strictEqual(getTelemetryConsent(), 'denied');
      assert.strictEqual(
        dom.window.localStorage.getItem(ANALYTICS_CONSENT_CACHE_KEY),
        'denied'
      );
      assert.strictEqual(
        container.querySelector('[data-testid="telemetry-consent-banner"]'),
        null
      );
    });
  });

  it('stays hidden when consent was already persisted and syncs with setAnalyticsConsent', async () => {
    await withBannerDom(async ({ container }) => {
      assert.strictEqual(
        container.querySelector('[data-testid="telemetry-consent-banner"]'),
        null
      );
    }, 'denied');

    await withBannerDom(async ({ container }) => {
      assert.ok(container.querySelector('[data-testid="telemetry-consent-banner"]'));
      await act(async () => {
        setAnalyticsConsent(true);
      });
      assert.strictEqual(
        container.querySelector('[data-testid="telemetry-consent-banner"]'),
        null
      );
    });
  });
});
