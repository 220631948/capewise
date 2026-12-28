/**
 * ============================================================
 * FILE: src/components/ai/__tests__/InsightPanelAndStreaming.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying InsightPanel abortable Maps context fetching,
 *   aiProvider regeneration dependency, sequence-guarded stream updates,
 *   and AIStreamingText error states + retry recovery.
 *
 * RESPONSIBILITIES:
 *   - Verify AIStreamingText hides completion footer and renders an inline
 *     error alert with retry button on pre-first-chunk and mid-stream errors.
 *   - Verify InsightPanel aborts stale /api/maps/* requests on parcel switch
 *     and aiProvider switch, blocks slow Parcel A responses from overwriting
 *     Parcel B, and recovers via AIStreamingText's Retry button.
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for AI parcel synthesis lifecycle and resilience.
 *
 * KEY ELEMENTS:
 *   - JSDOM React 19 test harness for AIStreamingText and InsightPanel
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:test, node:assert/strict
 *   - ../AIStreamingText, ../InsightPanel, @/services/geminiService
 *
 * DATA FLOW:
 *   Input: async generators (succeeding, pre-chunk failing, mid-stream failing),
 *          deferred fetch mocks, parcel/provider switches
 *   Output: DOM assertions on alerts, completion footer, retry recovery, and AbortSignals
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Created unit test suite for InsightPanel and AIStreamingText.
 * ============================================================
 */

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import { AIStreamingText } from '../AIStreamingText';
import { geminiService } from '@/services/geminiService';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevElement = globalThis.Element;
  const prevNode = globalThis.Node;
  const prevEvent = globalThis.Event;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevEventTarget = globalThis.EventTarget;
  const prevMutationObserver = globalThis.MutationObserver;
  const prevResizeObserver = (globalThis as unknown as Record<string, unknown>).ResizeObserver;
  const prevGetComputedStyle = (globalThis as unknown as Record<string, unknown>).getComputedStyle;
  const prevNodeFilter = (globalThis as unknown as Record<string, unknown>).NodeFilter;
  const prevSVGElement = (globalThis as unknown as Record<string, unknown>).SVGElement;

  (globalThis as unknown as Record<string, unknown>).window = dom.window;
  (globalThis as unknown as Record<string, unknown>).document = dom.window.document;
  (globalThis as unknown as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as unknown as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as unknown as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as unknown as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as unknown as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  (globalThis as unknown as Record<string, unknown>).EventTarget = dom.window.EventTarget;
  (globalThis as unknown as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as unknown as Record<string, unknown>).ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  (globalThis as unknown as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as unknown as Record<string, unknown>).NodeFilter = dom.window.NodeFilter;
  (globalThis as unknown as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as unknown as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      (globalThis as unknown as Record<string, unknown>).window = prevWindow;
      (globalThis as unknown as Record<string, unknown>).document = prevDocument;
      (globalThis as unknown as Record<string, unknown>).HTMLElement = prevHTMLElement;
      (globalThis as unknown as Record<string, unknown>).Element = prevElement;
      (globalThis as unknown as Record<string, unknown>).Node = prevNode;
      (globalThis as unknown as Record<string, unknown>).Event = prevEvent;
      (globalThis as unknown as Record<string, unknown>).CustomEvent = prevCustomEvent;
      (globalThis as unknown as Record<string, unknown>).EventTarget = prevEventTarget;
      (globalThis as unknown as Record<string, unknown>).MutationObserver = prevMutationObserver;
      (globalThis as unknown as Record<string, unknown>).ResizeObserver = prevResizeObserver;
      (globalThis as unknown as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
      (globalThis as unknown as Record<string, unknown>).NodeFilter = prevNodeFilter;
      (globalThis as unknown as Record<string, unknown>).SVGElement = prevSVGElement;
      dom.window.close();
    },
  };
}

async function* failingBeforeFirstChunk(): AsyncGenerator<string, void, unknown> {
  if (Date.now() < 0) yield '';
  throw new Error('Upstream Gemini timeout');
}

async function* failingMidStream(): AsyncGenerator<string, void, unknown> {
  yield 'Partial valuation summary for ERF 100.';
  throw new Error('Connection reset mid-stream');
}

async function* succeedingStream(text: string): AsyncGenerator<string, void, unknown> {
  yield text;
}

test('AIStreamingText shows inline error + retry and hides completion footer on pre-chunk and mid-stream failure', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  let retryClicks = 0;

  try {
    // 1. Failure before first chunk -> must NOT render blank, must hide completion footer, must show retry
    await act(async () => {
      root.render(
        React.createElement(AIStreamingText, {
          streamGenerator: failingBeforeFirstChunk(),
          onRetry: () => {
            retryClicks += 1;
          },
        }),
      );
    });

    const preChunkAlert = container.querySelector('[data-testid="ai-stream-error"]');
    assert.ok(preChunkAlert, 'Pre-first-chunk failure must render inline error alert');
    assert.ok(
      preChunkAlert.textContent?.includes('Upstream Gemini timeout'),
      'Error alert must show failure reason',
    );
    assert.equal(
      container.querySelector('[data-testid="ai-stream-complete-footer"]'),
      null,
      'Completion footer must be hidden on stream failure',
    );

    const retryBtn = container.querySelector('button');
    assert.ok(retryBtn, 'Retry button must be rendered when onRetry is provided');
    await act(async () => {
      retryBtn.click();
    });
    assert.equal(retryClicks, 1, 'Clicking Retry must invoke onRetry');

    // 2. Failure mid-stream -> preserves partial output, notes partial output, hides completion footer
    await act(async () => {
      root.render(
        React.createElement(AIStreamingText, {
          streamGenerator: failingMidStream(),
          onRetry: () => {
            retryClicks += 1;
          },
        }),
      );
    });

    const midAlert = container.querySelector('[data-testid="ai-stream-error"]');
    assert.ok(midAlert, 'Mid-stream failure must render inline error alert');
    assert.ok(
      container.textContent?.includes('Partial valuation summary for ERF 100.'),
      'Partial output must remain visible',
    );
    assert.ok(
      midAlert.textContent?.includes('partial output'),
      'Mid-stream alert must note partial output',
    );
    assert.equal(
      container.querySelector('[data-testid="ai-stream-complete-footer"]'),
      null,
      'Completion footer must stay hidden on mid-stream failure',
    );

    // 3. Successful retry stream -> clears error and shows completion footer
    await act(async () => {
      root.render(
        React.createElement(AIStreamingText, {
          streamGenerator: succeedingStream('Complete synthesis for ERF 100.'),
          onRetry: () => {
            retryClicks += 1;
          },
        }),
      );
    });

    assert.equal(container.querySelector('[data-testid="ai-stream-error"]'), null);
    assert.ok(
      container.querySelector('[data-testid="ai-stream-complete-footer"]'),
      'Completion footer must appear after successful stream',
    );
    assert.ok(container.textContent?.includes('Complete synthesis for ERF 100.'));
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('InsightPanel cancels stale /api/maps/* calls on parcel switch, reacts to aiProvider changes, and supports retry', async () => {
  const { dom, container, cleanup } = setupDom();
  const { InsightPanel } = await import('../InsightPanel');
  const root = createRoot(container);

  const prevFetch = globalThis.fetch;
  const origStreamParcelInsights = geminiService.streamParcelInsights;

  const fetchBatches: Array<{ signals: AbortSignal[]; resolve: () => void }> = [];
  const streamCalls: Array<{ parcelId: string; provider?: string }> = [];
  let shouldNextStreamFail = false;

  globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
    let currentBatch = fetchBatches[fetchBatches.length - 1];
    if (!currentBatch || currentBatch.signals.length >= 3) {
      let resolveBatch!: () => void;
      const promise = new Promise<void>((res) => {
        resolveBatch = res;
      });
      currentBatch = { signals: [], resolve: resolveBatch };
      (currentBatch as unknown as { promise: Promise<void> }).promise = promise;
      fetchBatches.push(currentBatch);
    }
    if (init?.signal) currentBatch.signals.push(init.signal);
    const batchPromise = (currentBatch as unknown as { promise: Promise<void> }).promise;
    return batchPromise.then(
      () =>
        new Response(JSON.stringify({ results: [{ elevation: 25 }], places: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
  }) as typeof fetch;

  geminiService.streamParcelInsights = ((feature: any, _context: any, options?: any) => {
    streamCalls.push({ parcelId: String(feature.id), provider: options?.provider });
    if (shouldNextStreamFail) {
      shouldNextStreamFail = false;
      return failingBeforeFirstChunk();
    }
    return succeedingStream(`Insight for ${feature.id} via ${options?.provider ?? 'default'}`);
  }) as typeof geminiService.streamParcelInsights;

  const parcelA = {
    id: 'parcel-A',
    erfNumber: '100',
    center: { lat: -33.92, lng: 18.42 },
  } as any;
  const parcelB = {
    id: 'parcel-B',
    erfNumber: '200',
    center: { lat: -33.95, lng: 18.45 },
  } as any;

  try {
    // 1. Render Parcel A (requests pending in batch 0)
    await act(async () => {
      root.render(React.createElement(InsightPanel, { feature: parcelA }));
    });
    assert.equal(fetchBatches.length, 1);
    assert.equal(fetchBatches[0].signals.length, 3);

    // 2. Switch immediately to Parcel B before Parcel A resolves
    await act(async () => {
      root.render(React.createElement(InsightPanel, { feature: parcelB }));
    });
    assert.equal(fetchBatches.length, 2);
    assert.ok(
      fetchBatches[0].signals.every((s) => s.aborted),
      'All three Parcel A /api/maps/* requests must be aborted on parcel switch',
    );

    // Resolve Parcel B first, then resolve stale Parcel A
    await act(async () => {
      fetchBatches[1].resolve();
    });
    await act(async () => {
      fetchBatches[0].resolve();
    });

    assert.equal(streamCalls.length, 1, 'Stale Parcel A must not trigger streamParcelInsights');
    assert.equal(streamCalls[0].parcelId, 'parcel-B');
    assert.equal(streamCalls[0].provider, 'proxy');
    assert.ok(container.textContent?.includes('Insight for parcel-B via proxy'));

    // 3. Switch aiProvider via AiProviderBadge Radix DropdownMenu -> must trigger regeneration with 'firebase-ai'
    const providerTrigger = Array.from<HTMLButtonElement>(
      container.querySelectorAll('button'),
    ).find((b) => b.textContent?.includes('Gemini Proxy'));
    assert.ok(providerTrigger, 'AiProviderBadge trigger button must be present');

    await act(async () => {
      providerTrigger.focus();
      providerTrigger.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    const firebaseOption = Array.from<HTMLElement>(
      dom.window.document.querySelectorAll('[role="menuitemradio"]'),
    ).find((el) => el.textContent?.includes('Firebase AI Logic'));
    assert.ok(firebaseOption, 'Firebase AI Logic provider radio item must be present');

    shouldNextStreamFail = true;
    await act(async () => {
      firebaseOption.click();
    });
    assert.equal(fetchBatches.length, 3, 'Changing aiProvider must trigger a fresh Maps context fetch');

    await act(async () => {
      fetchBatches[2].resolve();
    });
    assert.equal(streamCalls.length, 2);
    assert.equal(streamCalls[1].provider, 'firebase-ai');

    // Failed stream shows error alert and retry button
    assert.ok(
      container.querySelector('[data-testid="ai-stream-error"]'),
      'Failed stream must show error alert inside InsightPanel',
    );

    // 4. Click Retry -> regenerates and succeeds
    const retryButton = Array.from<HTMLButtonElement>(
      container.querySelectorAll('button'),
    ).find((b) => b.textContent?.includes('Retry synthesis'));
    assert.ok(retryButton, 'Retry button must be rendered on stream failure');
    await act(async () => {
      retryButton.click();
    });
    assert.equal(fetchBatches.length, 4, 'Clicking Retry must restart context fetch and synthesis');

    await act(async () => {
      fetchBatches[3].resolve();
    });
    assert.equal(container.querySelector('[data-testid="ai-stream-error"]'), null);
    assert.ok(container.textContent?.includes('Insight for parcel-B via firebase-ai'));
  } finally {
    globalThis.fetch = prevFetch;
    geminiService.streamParcelInsights = origStreamParcelInsights;
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
