/**
 * ============================================================
 * FILE: src/components/analytics/__tests__/AnalyticsConsentControl.unit.test.tsx
 * PURPOSE:
 *   Unit tests for POPIA-compliant AnalyticsConsentBanner,
 *   AnalyticsPreferencesTrigger, and resolveAnalyticsStatusSummary().
 *
 * RESPONSIBILITIES:
 *   - Verify consent stays denied by default ('unknown') on initial render.
 *   - Verify anonymous visitors and standard_user accounts can grant and
 *     revoke consent via banner and preference dialog without /app/settings.
 *   - Verify resolveAnalyticsStatusSummary() accurately reflects configured,
 *     unconfigured, granted, denied, and unknown states.
 *
 * ARCHITECTURE ROLE:
 *   Client UI unit test suite discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom
 *   - react, react-dom/client, react-router (MemoryRouter)
 *   - ../AnalyticsConsentControl
 *   - @/services/analytics/ga4AnalyticsHelper
 * ============================================================
 */

import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import {
  initAnalytics,
  getAnalyticsConsent,
  setAnalyticsConsent,
} from '@/services/analytics/ga4AnalyticsHelper';
import {
  AnalyticsConsentBanner,
  AnalyticsPreferencesTrigger,
  resolveAnalyticsStatusSummary,
} from '../AnalyticsConsentControl';

const originalEnvId = process.env.VITE_GA4_MEASUREMENT_ID;

let dom: JSDOM;
let rootContainer: HTMLDivElement;

function installDom() {
  dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });

  const win = dom.window as unknown as Record<string, unknown>;
  (globalThis as unknown as Record<string, unknown>).window = dom.window;
  (globalThis as unknown as Record<string, unknown>).document = dom.window.document;
  (globalThis as unknown as Record<string, unknown>).localStorage = dom.window.localStorage;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });
  (globalThis as unknown as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as unknown as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as unknown as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as unknown as Record<string, unknown>).NodeFilter = dom.window.NodeFilter;
  (globalThis as unknown as Record<string, unknown>).EventTarget = dom.window.EventTarget;
  (globalThis as unknown as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as unknown as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as unknown as Record<string, unknown>).KeyboardEvent = dom.window.KeyboardEvent;
  (globalThis as unknown as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
  (globalThis as unknown as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as unknown as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle;
  (globalThis as unknown as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0);
  (globalThis as unknown as Record<string, unknown>).cancelAnimationFrame = (id: number) =>
    clearTimeout(id);
  win.requestAnimationFrame = (globalThis as unknown as Record<string, unknown>).requestAnimationFrame;
  win.cancelAnimationFrame = (globalThis as unknown as Record<string, unknown>).cancelAnimationFrame;
  (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  win.gtag = () => {};

  rootContainer = dom.window.document.getElementById('root') as HTMLDivElement;
}

describe('AnalyticsConsentControl (POPIA public & standard_user UI)', () => {
  beforeEach(() => {
    installDom();
    dom.window.localStorage.clear();
    process.env.VITE_GA4_MEASUREMENT_ID = 'G-TESTCONSENT1';
    initAnalytics();
  });

  afterEach(() => {
    if (originalEnvId !== undefined) {
      process.env.VITE_GA4_MEASUREMENT_ID = originalEnvId;
    } else {
      delete process.env.VITE_GA4_MEASUREMENT_ID;
    }
    dom?.window.close();
  });

  test('banner renders when consent is unknown (denied by default) and grants consent on opt-in', async () => {
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(rootContainer);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(AnalyticsConsentBanner),
        ),
      );
    });

    assert.equal(getAnalyticsConsent(), 'unknown');
    const banner = dom.window.document.querySelector('[data-testid="analytics-consent-banner"]');
    assert.ok(banner, 'POPIA consent banner should be visible when consent is unknown');

    const allowButton = (
      Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[]
    ).find((btn) => btn.textContent?.trim() === 'Allow analytics');
    assert.ok(allowButton, 'Allow analytics button should be rendered');

    await act(async () => {
      allowButton.click();
    });

    assert.equal(getAnalyticsConsent(), 'granted');
    assert.equal(
      dom.window.document.querySelector('[data-testid="analytics-consent-banner"]'),
      null,
      'banner should dismiss after visitor grants consent',
    );

    await act(async () => {
      root.unmount();
    });
  });

  test('public footer and standard_user preference dialog allows granting and revoking consent without /app/settings', async () => {
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(rootContainer);

    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(AnalyticsPreferencesTrigger, { variant: 'footer-link' }),
        ),
      );
    });

    const trigger = dom.window.document.querySelector(
      '[data-testid="analytics-preferences-trigger"]',
    ) as HTMLButtonElement | null;
    assert.ok(trigger, 'Analytics Preferences trigger must render');

    await act(async () => {
      trigger.click();
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    const dialog = dom.window.document.querySelector('[data-testid="analytics-preferences-dialog"]');
    assert.ok(dialog, 'Analytics Preferences dialog should open');
    assert.match(dialog.textContent || '', /denied by default under POPIA/i);

    const allowBtn = (
      Array.from(dialog.querySelectorAll('button')) as HTMLButtonElement[]
    ).find((btn) => btn.textContent?.trim() === 'Allow analytics');
    assert.ok(allowBtn);

    await act(async () => {
      allowBtn.click();
    });
    assert.equal(getAnalyticsConsent(), 'granted');
    assert.match(dialog.textContent || '', /GA4 measurement is active/i);

    const revokeBtn = (
      Array.from(dialog.querySelectorAll('button')) as HTMLButtonElement[]
    ).find((btn) => btn.textContent?.trim() === 'Revoke / Keep off');
    assert.ok(revokeBtn);

    await act(async () => {
      revokeBtn.click();
    });
    assert.equal(getAnalyticsConsent(), 'denied');
    assert.match(dialog.textContent || '', /Consent is denied/i);

    await act(async () => {
      root.unmount();
    });
  });

  test('resolveAnalyticsStatusSummary accurately reflects live consent and GA4 measurement config', () => {
    const unconfiguredOff = resolveAnalyticsStatusSummary('unknown', false, false);
    assert.equal(unconfiguredOff.label, 'Not configured');
    assert.equal(unconfiguredOff.tone, 'info');
    assert.match(unconfiguredOff.description, /no GA4 measurement ID is configured/i);

    const unconfiguredGranted = resolveAnalyticsStatusSummary('granted', false, false);
    assert.equal(unconfiguredGranted.label, 'Not configured');
    assert.match(unconfiguredGranted.description, /Consent is granted.*no GA4 measurement ID/i);

    const configuredUnknown = resolveAnalyticsStatusSummary('unknown', true, false);
    assert.equal(configuredUnknown.label, 'Disabled');
    assert.equal(configuredUnknown.tone, 'warning');
    assert.match(configuredUnknown.description, /denied by default/i);

    const configuredDenied = resolveAnalyticsStatusSummary('denied', true, false);
    assert.equal(configuredDenied.label, 'Disabled');
    assert.match(configuredDenied.description, /Consent is denied/i);

    const configuredEnabled = resolveAnalyticsStatusSummary('granted', true, true);
    assert.equal(configuredEnabled.label, 'Enabled');
    assert.equal(configuredEnabled.tone, 'success');
    assert.match(configuredEnabled.description, /GA4 measurement is active/i);

    // Ensure setAnalyticsConsent toggles cleanly
    setAnalyticsConsent(true);
    assert.equal(getAnalyticsConsent(), 'granted');
  });
});
