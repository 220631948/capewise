/**
 * ============================================================
 * FILE: src/components/ai/__tests__/MarketChatPanel.cancellation.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying MarketChatPanel stream cancellation on Clear Chat
 *   and Close actions, stale chunk dropping across generations, and
 *   AbortSignal forwarding in geminiService.streamMarketChat.
 *
 * RESPONSIBILITIES:
 *   - Verify clicking Clear Chat during an active stream aborts the signal
 *     and ignores any late-arriving chunks.
 *   - Verify clicking Close during an active stream aborts the signal and
 *     invokes onClose.
 *   - Verify geminiService.streamMarketChat preserves guest local fallback
 *     and honors AbortSignal cancellation.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite under src/components/ai/__tests__/ executed by node:test.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - react, react-dom/client, jsdom
 *   - @/components/ai/MarketChatPanel
 *   - @/services/geminiService
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Initial creation covering MarketChatPanel stream cancellation.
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
  const prevCustomEvent = globalThis.CustomEvent;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  // JSDOM does not implement scrollIntoView
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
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
    await fn({ container, mount });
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
    (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value'
  )?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

describe('MarketChatPanel stream cancellation', () => {
  it('aborts active stream on Clear Chat and ignores late chunks', async () => {
    let capturedSignal: AbortSignal | undefined;
    let releaseSecondChunk!: () => void;
    const secondChunkGate = new Promise<void>((resolve) => {
      releaseSecondChunk = resolve;
    });

    const origStreamMarketChat = geminiService.streamMarketChat;
    geminiService.streamMarketChat = async function* (
      _query: string,
      _viewportStats: Record<string, unknown>,
      signal?: AbortSignal
    ) {
      capturedSignal = signal;
      yield 'First chunk ';
      await secondChunkGate;
      // Simulate a misbehaving generator that still yields a late chunk even after abort
      yield 'STALE LATE CHUNK';
    };

    try {
      await withDom(async ({ container, mount }) => {
        await mount(
          React.createElement(MarketChatPanel, {
            onClose: () => {},
            viewportStats: { suburb: 'Sea Point' },
          })
        );

        const input = container.querySelector('input') as HTMLInputElement;
        const form = container.querySelector('form') as HTMLFormElement;
        assert.ok(input && form);

        await act(async () => {
          setInputValue(input, 'What is the median valuation?');
        });

        await act(async () => {
          form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 10));
        });

        assert.ok(capturedSignal, 'Expected AbortSignal to be passed to streamMarketChat');
        assert.strictEqual(capturedSignal.aborted, false);
        assert.ok(container.textContent?.includes('First chunk'));

        // Click Clear Chat while stream is still open
        const clearBtn = container.querySelector(
          'button[aria-label="Clear chat history"]'
        ) as HTMLButtonElement;
        assert.ok(clearBtn);

        await act(async () => {
          clearBtn.click();
        });

        assert.strictEqual(capturedSignal.aborted, true);
        assert.ok(container.textContent?.includes('Chat history cleared.'));

        // Release late chunk and confirm it does not mutate cleared messages
        releaseSecondChunk();
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });

        assert.ok(!container.textContent?.includes('STALE LATE CHUNK'));
        assert.ok(!container.textContent?.includes('First chunk'));
        assert.ok(container.textContent?.includes('Chat history cleared.'));
      });
    } finally {
      geminiService.streamMarketChat = origStreamMarketChat;
    }
  });

  it('aborts active stream when Close is clicked', async () => {
    let capturedSignal: AbortSignal | undefined;
    let closed = false;
    let releaseStream!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseStream = resolve;
    });

    const origStreamMarketChat = geminiService.streamMarketChat;
    geminiService.streamMarketChat = async function* (
      _query: string,
      _viewportStats: Record<string, unknown>,
      signal?: AbortSignal
    ) {
      capturedSignal = signal;
      yield 'Streaming...';
      await gate;
    };

    try {
      await withDom(async ({ container, mount }) => {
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
          setInputValue(input, 'Check zoning');
        });
        await act(async () => {
          form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 10));
        });

        const closeBtn = container.querySelector(
          'button[aria-label="Close Market Analyst AI panel"]'
        ) as HTMLButtonElement;
        assert.ok(closeBtn);

        await act(async () => {
          closeBtn.click();
        });

        assert.strictEqual(closed, true);
        assert.strictEqual(capturedSignal?.aborted, true);
        releaseStream();
      });
    } finally {
      geminiService.streamMarketChat = origStreamMarketChat;
    }
  });

  it('aborts active stream on Stop click, preserves partial content, and re-enables submission', async () => {
    const capturedSignals: Array<AbortSignal | undefined> = [];
    let releaseFirstStream!: () => void;
    const firstStreamGate = new Promise<void>((resolve) => {
      releaseFirstStream = resolve;
    });
    let callCount = 0;

    const origStreamMarketChat = geminiService.streamMarketChat;
    geminiService.streamMarketChat = async function* (
      query: string,
      _viewportStats: Record<string, unknown>,
      signal?: AbortSignal
    ) {
      callCount += 1;
      capturedSignals.push(signal);
      if (callCount === 1) {
        yield 'Partial market insight ';
        await firstStreamGate;
        yield 'SHOULD NOT APPEAR AFTER STOP';
      } else {
        yield `Follow-up answer for: ${query}`;
      }
    };

    try {
      await withDom(async ({ container, mount }) => {
        await mount(
          React.createElement(MarketChatPanel, {
            onClose: () => {},
            viewportStats: { visibleParcelCount: 4 },
          })
        );

        const input = container.querySelector('input') as HTMLInputElement;
        const form = container.querySelector('form') as HTMLFormElement;
        assert.ok(input && form);

        await act(async () => {
          setInputValue(input, 'Summarize valuations');
        });
        await act(async () => {
          form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 10));
        });

        assert.strictEqual(input.disabled, true, 'Input should be disabled while streaming');
        assert.ok(container.textContent?.includes('Partial market insight'));

        const stopBtn = container.querySelector(
          'button[aria-label="Stop generating response"]'
        ) as HTMLButtonElement;
        assert.ok(stopBtn, 'Expected active Stop button while streaming');
        assert.strictEqual(stopBtn.disabled, false);

        await act(async () => {
          stopBtn.click();
        });

        assert.strictEqual(capturedSignals[0]?.aborted, true, 'Stop button must abort active signal');
        assert.strictEqual(input.disabled, false, 'Input must unlock immediately after Stop');
        assert.ok(container.textContent?.includes('Partial market insight'), 'Partial content must be preserved');

        // Release blocked generator and ensure late chunk is ignored
        releaseFirstStream();
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });
        assert.ok(!container.textContent?.includes('SHOULD NOT APPEAR AFTER STOP'));

        // Verify user can submit a follow-up question right after stopping
        await act(async () => {
          setInputValue(input, 'Check zoning breakdown');
        });
        const sendBtn = container.querySelector(
          'button[aria-label="Send message"]'
        ) as HTMLButtonElement;
        assert.ok(sendBtn, 'Send button should reappear after stopping');
        assert.strictEqual(sendBtn.disabled, false);

        await act(async () => {
          form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });

        assert.strictEqual(callCount, 2);
        assert.ok(container.textContent?.includes('Follow-up answer for: Check zoning breakdown'));
      });
    } finally {
      geminiService.streamMarketChat = origStreamMarketChat;
    }
  });

  it('geminiService.streamMarketChat preserves guest local fallback and honors AbortSignal', async () => {
    // Unauthenticated guest path falls back to local deterministic engine
    const chunks: string[] = [];
    for await (const chunk of geminiService.streamMarketChat('What is the price?', {})) {
      chunks.push(chunk);
    }
    assert.ok(chunks.join('').includes('Local Market Analysis'));

    // Pre-aborted signal yields nothing
    const controller = new AbortController();
    controller.abort();
    const abortedChunks: string[] = [];
    for await (const chunk of geminiService.streamMarketChat('What is the price?', {}, controller.signal)) {
      abortedChunks.push(chunk);
    }
    assert.strictEqual(abortedChunks.length, 0);
  });
});
