/**
 * ============================================================
 * FILE: src/pages/app/__tests__/AnalyticsPage.aiGuardrails.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying honest demo-data guardrails, live suburb/area links,
 *   AbortController cancellation on region switches, and accurate sign-in,
 *   quota, and server-proxy error copy on AnalyticsPage.
 *
 * RESPONSIBILITIES:
 *   - Verify Embedded AI Analyst displays SEED DATA — DEMO labeling and links
 *     to /app/suburbs and /app/areas instead of claiming live Deeds/GV2022 synthesis
 *   - Verify handleGenerateAiReport aborts in-flight requests when selectedRegion
 *     changes and discards stale responses
 *   - Verify accurate sign-in, quota, and proxy error messages with zero
 *     references to configuring a Gemini API key in Settings
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for AnalyticsPage AI demo honesty and abort lifecycle.
 *
 * KEY ELEMENTS:
 *   - formatAnalyticsAiError pure helper assertions
 *   - JSDOM React 19 interactive test harness for AnalyticsPage
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, react-dom/server, jsdom, node:test, node:assert/strict
 *   - ../AnalyticsPage, @/contexts/ProfileContext, @/services/geminiService
 *
 * DATA FLOW:
 *   Input: AnalyticsPage rendered with mocked ProfileContext and geminiService
 *   Output: DOM assertions on demo badges, links, AbortSignal cancellation, and errors
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created unit test suite for AnalyticsPage AI guardrails.
 * ============================================================
 */

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import { ProfileContext } from '@/contexts/useProfile';
import { geminiService } from '@/services/geminiService';

const mockProfileContext = {
  profile: {
    uid: 'test-analyst',
    email: 'analyst@capewise.test',
    displayName: 'Test Analyst',
    role: 'standard_user' as const,
    tenantId: 'tenant-test',
  },
  loading: false,
  error: null,
  refreshProfile: async () => {},
} as unknown as React.ContextType<typeof ProfileContext>;

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevElement = globalThis.Element;
  const prevSVGElement = globalThis.SVGElement;
  const prevNode = globalThis.Node;
  const prevResizeObserver = globalThis.ResizeObserver;
  const prevLocalStorage = globalThis.localStorage;
  const prevRaf = globalThis.requestAnimationFrame;
  const prevCaf = globalThis.cancelAnimationFrame;
  const prevGetComputedStyle = globalThis.getComputedStyle;

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  (globalThis as unknown as Record<string, unknown>).window = dom.window;
  (globalThis as unknown as Record<string, unknown>).document = dom.window.document;
  (globalThis as unknown as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as unknown as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as unknown as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as unknown as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as unknown as Record<string, unknown>).ResizeObserver = MockResizeObserver;
  (globalThis as unknown as Record<string, unknown>).localStorage = dom.window.localStorage;
  (globalThis as unknown as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  (globalThis as unknown as Record<string, unknown>).cancelAnimationFrame = (id: number) =>
    clearTimeout(id);
  (globalThis as unknown as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle;
  (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      (globalThis as unknown as Record<string, unknown>).window = prevWindow;
      (globalThis as unknown as Record<string, unknown>).document = prevDocument;
      (globalThis as unknown as Record<string, unknown>).HTMLElement = prevHTMLElement;
      (globalThis as unknown as Record<string, unknown>).Element = prevElement;
      (globalThis as unknown as Record<string, unknown>).SVGElement = prevSVGElement;
      (globalThis as unknown as Record<string, unknown>).Node = prevNode;
      (globalThis as unknown as Record<string, unknown>).ResizeObserver = prevResizeObserver;
      (globalThis as unknown as Record<string, unknown>).localStorage = prevLocalStorage;
      (globalThis as unknown as Record<string, unknown>).requestAnimationFrame = prevRaf;
      (globalThis as unknown as Record<string, unknown>).cancelAnimationFrame = prevCaf;
      (globalThis as unknown as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    },
  };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

test('formatAnalyticsAiError returns accurate sign-in, quota, and proxy copy without referencing Settings API key', async () => {
  const { cleanup } = setupDom();
  try {
    const { formatAnalyticsAiError } = await import('../AnalyticsPage');
    const authMsg = formatAnalyticsAiError('unauthorized');
    assert.ok(/sign in/i.test(authMsg), 'Unauthorized copy must ask user to sign in');
    assert.ok(!/api key|settings/i.test(authMsg), 'Unauthorized copy must not reference API key in Settings');

    const quotaMsg = formatAnalyticsAiError('quota');
    assert.ok(/quota/i.test(quotaMsg), 'Quota copy must mention quota limit');
    assert.ok(!/api key|settings/i.test(quotaMsg), 'Quota copy must not reference API key in Settings');

    const unavailableMsg = formatAnalyticsAiError('unavailable');
    assert.ok(/server-side AI service/i.test(unavailableMsg), 'Unavailable copy must mention server-side service');
    assert.ok(!/api key|settings/i.test(unavailableMsg), 'Unavailable copy must not reference API key in Settings');
  } finally {
    cleanup();
  }
});

test('AnalyticsPage Embedded AI Analyst displays SEED DATA — DEMO labeling and links to /app/suburbs and /app/areas', async () => {
  const { cleanup } = setupDom();
  try {
    const { AnalyticsPage } = await import('../AnalyticsPage');
    const html = renderToStaticMarkup(
      React.createElement(
        ProfileContext.Provider,
        { value: mockProfileContext },
        React.createElement(AnalyticsPage),
      ),
    );

    assert.ok(html.includes('SEED DATA — DEMO'), 'Page must include SEED DATA — DEMO badge');
    assert.ok(html.includes('href="/app/suburbs"'), 'Embedded AI Analyst must link to /app/suburbs');
    assert.ok(html.includes('href="/app/areas"'), 'Embedded AI Analyst must link to /app/areas');
    assert.ok(
      !html.includes('GV2022 dataset'),
      'Embedded AI Analyst must not claim live GV2022 dataset synthesis',
    );
    assert.ok(
      !html.includes('trigger real-time Cape Town property insights'),
      'Embedded AI Analyst must not claim real-time property insights for static demo seeds',
    );
  } finally {
    cleanup();
  }
});

test('AnalyticsPage aborts in-flight AI report on region switch and surfaces accurate error copy on failure', async () => {
  const { dom, container, cleanup } = setupDom();
  const { AnalyticsPage } = await import('../AnalyticsPage');
  const root = createRoot(container);
  const originalGenerateText = geminiService.generateText;

  const calls: Array<{
    signal: AbortSignal | undefined;
    deferred: Deferred<string | null>;
    onErrorStatus?: (reason: 'unauthorized' | 'quota' | 'unavailable' | 'aborted') => void;
  }> = [];

  geminiService.generateText = (_prompt, _sys, signal, options) => {
    const deferred = createDeferred<string | null>();
    calls.push({ signal, deferred, onErrorStatus: options?.onErrorStatus });
    return deferred.promise;
  };

  try {
    await act(async () => {
      root.render(
        React.createElement(
          ProfileContext.Provider,
          { value: mockProfileContext },
          React.createElement(AnalyticsPage),
        ),
      );
    });

    const generateBtn = container.querySelector('#ai-generate-insights-btn') as HTMLButtonElement | null;
    const regionSelect = container.querySelector('#analytics-region-select') as HTMLSelectElement | null;
    assert.ok(generateBtn, 'Generate AI Market Report button should exist');
    assert.ok(regionSelect, 'Region selector should exist');

    // Trigger AI report for Atlantic Seaboard
    await act(async () => {
      generateBtn.click();
    });

    assert.equal(calls.length, 1, 'Clicking generate should invoke geminiService.generateText');
    assert.equal(calls[0].signal?.aborted, false, 'In-flight request signal should be active');

    // Switch region to City Bowl while request is still in-flight
    await act(async () => {
      const valueSetter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLSelectElement.prototype,
        'value',
      )?.set;
      valueSetter?.call(regionSelect, 'City Bowl');
      regionSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });

    assert.equal(
      calls[0].signal?.aborted,
      true,
      'Switching selectedRegion must abort the in-flight AI report request',
    );

    // Resolve stale Atlantic Seaboard response late — must NOT render
    await act(async () => {
      calls[0].deferred.resolve('STALE ATLANTIC SEABOARD BRIEF');
      await calls[0].deferred.promise;
    });

    assert.ok(
      !container.textContent?.includes('STALE ATLANTIC SEABOARD BRIEF'),
      'Stale brief from aborted region request must not render after region switch',
    );

    // Trigger again on City Bowl and simulate unauthorized 401
    await act(async () => {
      generateBtn.click();
    });
    assert.equal(calls.length, 2);

    await act(async () => {
      calls[1].onErrorStatus?.('unauthorized');
      calls[1].deferred.resolve(null);
      await calls[1].deferred.promise;
    });

    assert.ok(
      container.textContent?.includes('Sign in required to generate an AI market brief'),
      'Unauthorized response must display sign-in prompt copy',
    );
    assert.ok(
      !container.textContent?.includes('Gemini API key in Settings'),
      'Error copy must never instruct users to check Gemini API key in Settings',
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    geminiService.generateText = originalGenerateText;
    cleanup();
  }
});
