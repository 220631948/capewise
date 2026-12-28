/**
 * ============================================================
 * FILE: src/components/ai/__tests__/MarketChatAndGisAgent.unit.test.tsx
 * PURPOSE:
 *   Unit tests for MarketChatPanel:
 *   - Verifies active streams are aborted on clear or close and stale chunks
 *     never leak into conversation state.
 *
 * RESPONSIBILITIES:
 *   - Mount MarketChatPanel in JSDOM.
 *   - Stub geminiService.streamMarketChat cleanly.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite verifying stream lifecycle safety in MarketChatPanel.
 *
 * KEY ELEMENTS:
 *   - withDom JSDOM mount helper
 *   - MarketChatPanel abort/clear/close tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/client, jsdom
 *   - @/components/ai/MarketChatPanel
 *   - @/services/geminiService
 *
 * DATA FLOW:
 *   Input: Simulated user input and clear/close clicks.
 *   Output: AbortSignal state and DOM message assertions.
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Initial creation for MarketChatPanel and legacy panel.
 *   - 2026-12-28: Removed legacy GisAgentPanel suite after retirement in favor of UnifiedIntelligenceRail.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MarketChatPanel } from '@/components/ai/MarketChatPanel';
import { geminiService } from '@/services/geminiService';

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevNavigator = globalThis.navigator;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevHTMLInputElement = globalThis.HTMLInputElement;
  const prevHTMLTextAreaElement = globalThis.HTMLTextAreaElement;
  const prevEvent = globalThis.Event;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevLocalStorage = globalThis.localStorage;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  if (!dom.window.HTMLElement.prototype.scrollIntoView) {
    dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  }

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).HTMLInputElement = dom.window.HTMLInputElement;
  (globalThis as Record<string, unknown>).HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
  (globalThis as Record<string, unknown>).Event = dom.window.Event;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
  Object.defineProperty(globalThis, 'localStorage', {
    value: dom.window.localStorage,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ dom, container, mount });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    Object.defineProperty(globalThis, 'navigator', {
      value: prevNavigator,
      configurable: true,
      writable: true,
    });
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).HTMLInputElement = prevHTMLInputElement;
    (globalThis as Record<string, unknown>).HTMLTextAreaElement = prevHTMLTextAreaElement;
    (globalThis as Record<string, unknown>).Event = prevEvent;
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    Object.defineProperty(globalThis, 'localStorage', {
      value: prevLocalStorage,
      configurable: true,
      writable: true,
    });
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
  }
}

function setReactInputValue(
  el: HTMLInputElement | HTMLTextAreaElement,
  value: string,
  dom: JSDOM
) {
  const proto =
    el.tagName === 'TEXTAREA'
      ? dom.window.HTMLTextAreaElement.prototype
      : dom.window.HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(el, value);
  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
}

describe('MarketChatPanel stream cancellation', () => {
  it('aborts active stream on clear and prevents stale chunks from leaking into messages', async () => {
    const originalStream = geminiService.streamMarketChat;
    let capturedSignal: AbortSignal | undefined;
    let releaseSecondChunk!: () => void;

    geminiService.streamMarketChat = async function* (_query, _stats, signal) {
      capturedSignal = signal;
      yield 'First chunk ';
      await new Promise<void>((resolve) => {
        releaseSecondChunk = resolve;
      });
      yield 'STALE CHUNK AFTER CLEAR';
    };

    try {
      await withDom(async ({ dom, container, mount }) => {
        await mount(
          React.createElement(MarketChatPanel, {
            onClose: () => {},
            viewportStats: { count: 10 },
          })
        );

        const input = container.querySelector('input') as HTMLInputElement;
        const form = container.querySelector('form') as HTMLFormElement;
        assert.ok(input && form);

        await act(async () => {
          setReactInputValue(input, 'What are trends in Sea Point?', dom);
        });

        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
          await new Promise((r) => setTimeout(r, 10));
        });

        assert.ok(container.textContent?.includes('First chunk'));
        assert.equal(capturedSignal?.aborted, false);

        const clearBtn = container.querySelector('button[aria-label="Clear chat history"]') as HTMLButtonElement;
        assert.ok(clearBtn);

        await act(async () => {
          clearBtn.click();
        });

        assert.equal(capturedSignal?.aborted, true, 'Clear chat must abort the active stream');
        assert.ok(container.textContent?.includes('Chat history cleared.'));

        await act(async () => {
          releaseSecondChunk();
          await new Promise((r) => setTimeout(r, 20));
        });

        assert.ok(
          !container.textContent?.includes('STALE CHUNK AFTER CLEAR'),
          'Stale chunk after clear must not leak into chat messages'
        );
      });
    } finally {
      geminiService.streamMarketChat = originalStream;
    }
  });

  it('aborts active stream when closing MarketChatPanel', async () => {
    const originalStream = geminiService.streamMarketChat;
    let capturedSignal: AbortSignal | undefined;
    let closed = false;

    geminiService.streamMarketChat = async function* (_query, _stats, signal) {
      capturedSignal = signal;
      yield 'Streaming...';
      await new Promise<void>(() => {
        // Stay pending until aborted
      });
    };

    try {
      await withDom(async ({ dom, container, mount }) => {
        await mount(
          React.createElement(MarketChatPanel, {
            onClose: () => {
              closed = true;
            },
            viewportStats: {},
          })
        );

        const input = container.querySelector('input') as HTMLInputElement;
        const form = container.querySelector('form') as HTMLFormElement;

        await act(async () => {
          setReactInputValue(input, 'Zoning overview', dom);
        });
        await act(async () => {
          form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
          await new Promise((r) => setTimeout(r, 10));
        });

        const closeBtn = container.querySelector(
          'button[aria-label="Close Market Analyst AI panel"]'
        ) as HTMLButtonElement;
        assert.ok(closeBtn);

        await act(async () => {
          closeBtn.click();
        });

        assert.equal(capturedSignal?.aborted, true, 'Closing panel must abort the active stream');
        assert.equal(closed, true);
      });
    } finally {
      geminiService.streamMarketChat = originalStream;
    }
  });
});
