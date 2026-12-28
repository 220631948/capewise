/**
 * ============================================================
 * FILE: src/pages/__tests__/PrivacyPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for PrivacyPage verifying the public Analytics Consent
 *   preference card (default denied, opt-in lazy gtag.js injection,
 *   opt-out revocation) and full rendering of the POPIA Section 72
 *   processor register from src/config/processorRegister.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify unauthenticated visitors can toggle analytics consent on /privacy
 *   - Verify toggling consent persists to localStorage and gates gtag.js injection
 *   - Verify every PROCESSOR_REGISTER entry renders in the Section 72 table
 *
 * ARCHITECTURE ROLE:
 *   Component regression suite for the public /privacy trust surface.
 *
 * KEY ELEMENTS:
 *   - PrivacyPage
 *   - PROCESSOR_REGISTER
 *   - initAnalytics, getAnalyticsConsent
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-router
 *   - @/pages/PrivacyPage
 *   - @/config/processorRegister
 *   - @/services/analytics/ga4AnalyticsHelper
 *
 * DATA FLOW:
 *   Input: JSDOM window/document + localStorage + VITE_GA4_MEASUREMENT_ID
 *   Output: DOM assertions on rendered Switch state, scripts, and table rows
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit test suite for public consent control and
 *     processor register table rendering.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { PROCESSOR_REGISTER } from '@/config/processorRegister';
import { ANALYTICS_CONSENT_CACHE_KEY } from '@/types/analytics';

async function withPrivacyDom(
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><head></head><body><div id="app"></div></body></html>', {
    url: 'http://localhost/privacy',
  });

  const g = globalThis as Record<string, unknown>;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    HTMLElement: g.HTMLElement,
    HTMLFormElement: g.HTMLFormElement,
    HTMLButtonElement: g.HTMLButtonElement,
    HTMLInputElement: g.HTMLInputElement,
    Element: g.Element,
    Node: g.Node,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  const originalEnvId = process.env.VITE_GA4_MEASUREMENT_ID;
  process.env.VITE_GA4_MEASUREMENT_ID = 'G-PRIVACYTEST1';

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: ReturnType<typeof setTimeout>) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { initAnalytics } = await import('@/services/analytics/ga4AnalyticsHelper');
  initAnalytics();

  const { createRoot } = await import('react-dom/client');
  const { PrivacyPage } = await import('@/pages/PrivacyPage');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/privacy'] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/privacy',
              element: React.createElement(PrivacyPage),
            }),
          ),
        ),
      );
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    if (originalEnvId !== undefined) {
      process.env.VITE_GA4_MEASUREMENT_ID = originalEnvId;
    } else {
      delete process.env.VITE_GA4_MEASUREMENT_ID;
    }
    initAnalytics();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete g[key];
      } else {
        g[key] = value;
      }
    }
    dom.window.close();
  }
}

describe('PrivacyPage public analytics consent & Section 72 register', () => {
  it('defaults to denied with zero GA4 scripts and lets visitors opt in and back out', async () => {
    await withPrivacyDom(async ({ dom, container }) => {
      const switchEl = container.querySelector('#public-ga4-consent') as HTMLButtonElement | null;
      assert.ok(switchEl, 'expected public GA4 consent switch on /privacy');
      assert.equal(switchEl.getAttribute('aria-checked'), 'false');
      assert.equal(dom.window.document.querySelectorAll('script[data-ga4]').length, 0);

      // Opt in
      await act(async () => {
        switchEl.click();
      });

      assert.equal(switchEl.getAttribute('aria-checked'), 'true');
      assert.equal(dom.window.localStorage.getItem(ANALYTICS_CONSENT_CACHE_KEY), 'granted');
      assert.equal(dom.window.document.querySelectorAll('script[data-ga4]').length, 1);
      assert.ok(container.textContent?.includes('Opted in'));

      // Opt back out
      await act(async () => {
        switchEl.click();
      });

      assert.equal(switchEl.getAttribute('aria-checked'), 'false');
      assert.equal(dom.window.localStorage.getItem(ANALYTICS_CONSENT_CACHE_KEY), 'denied');
      assert.ok(container.textContent?.includes('Denied (default)'));
    });
  });

  it('renders every processor from PROCESSOR_REGISTER in the POPIA Section 72 table', async () => {
    await withPrivacyDom(async ({ container }) => {
      const table = container.querySelector('table[aria-labelledby="popia-cross-border-register-heading"]');
      assert.ok(table, 'expected POPIA Section 72 processor register table');
      const rows = table.querySelectorAll('tbody tr');
      assert.equal(rows.length, PROCESSOR_REGISTER.length);

      const tableText = table.textContent ?? '';
      for (const entry of PROCESSOR_REGISTER) {
        assert.ok(
          tableText.includes(entry.name),
          `Section 72 table missing processor name: ${entry.name}`,
        );
        assert.ok(
          tableText.includes(entry.hostingRegion),
          `Section 72 table missing hosting region: ${entry.hostingRegion}`,
        );
      }
    });
  });
});
