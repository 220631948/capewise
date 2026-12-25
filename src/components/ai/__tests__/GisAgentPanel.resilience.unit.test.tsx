/**
 * ============================================================
 * FILE: src/components/ai/__tests__/GisAgentPanel.resilience.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying GisAgentPanel HTTP error surfacing and bounded
 *   polling termination on timeout or repeated poll errors.
 *
 * RESPONSIBILITIES:
 *   - Verify non-OK /api/gisAgent responses surface an inline error alert
 *     without discarding the user's typed query.
 *   - Verify polling stops after the configured timeout and marks the
 *     pending report as errored.
 *   - Verify polling stops after repeated consecutive poll errors and
 *     marks the pending report as errored.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite under src/components/ai/__tests__/ executed by node:test.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - react, react-dom/client, jsdom
 *   - @/components/ai/GisAgentPanel
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Initial creation covering HTTP error handling and bounded polling.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { GisAgentPanel } from '@/components/ai/GisAgentPanel';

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
  const prevLocalStorage = globalThis.localStorage;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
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
    Object.defineProperty(globalThis, 'localStorage', {
      value: prevLocalStorage,
      configurable: true,
      writable: true,
    });
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

function setTextAreaValue(el: HTMLTextAreaElement, value: string): void {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLTextAreaElement.prototype,
    'value'
  )?.set;
  nativeSetter?.call(el, value);
  el.dispatchEvent(new window.Event('input', { bubbles: true }));
}

function findButtonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const buttons = Array.from(container.querySelectorAll('button'));
  const match = buttons.find((btn) => btn.textContent?.includes(text));
  assert.ok(match, `Expected button containing "${text}"`);
  return match;
}

describe('GisAgentPanel error handling and bounded polling', () => {
  it('surfaces an inline error alert on non-OK /api/gisAgent response and preserves query', async () => {
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'GIS backend unavailable' }), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      await withDom(async ({ container, mount }) => {
        await mount(React.createElement(GisAgentPanel));

        const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
        assert.ok(textarea);

        await act(async () => {
          setTextAreaValue(textarea, 'Buffer Cape Town Station 500m');
        });

        const executeBtn = findButtonByText(container, 'Execute');
        await act(async () => {
          executeBtn.click();
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });

        const alertEl = container.querySelector('[role="alert"]');
        assert.ok(alertEl, 'Expected inline error alert to render');
        assert.ok(alertEl.textContent?.includes('GIS backend unavailable'));
        assert.strictEqual(textarea.value, 'Buffer Cape Town Station 500m');
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('stops polling after configured timeout and marks report as error', async () => {
    const prevFetch = globalThis.fetch;
    let pollCalls = 0;

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ reportId: 'rep-timeout-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      await withDom(async ({ container, mount }) => {
        await mount(
          React.createElement(GisAgentPanel, {
            pollIntervalMs: 15,
            pollTimeoutMs: 45,
            maxPollErrors: 5,
            fetchReportStatus: async () => {
              pollCalls += 1;
              return { status: 'processing' as const };
            },
          })
        );

        const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
        await act(async () => {
          setTextAreaValue(textarea, 'Analyze floodplains');
        });

        const executeBtn = findButtonByText(container, 'Execute');
        await act(async () => {
          executeBtn.click();
        });

        await act(async () => {
          await new Promise((r) => setTimeout(r, 120));
        });

        const callsAfterTimeout = pollCalls;
        assert.ok(container.textContent?.includes('Analysis timed out'));

        // Verify polling actually stopped (no further calls after timeout)
        await act(async () => {
          await new Promise((r) => setTimeout(r, 60));
        });
        assert.strictEqual(pollCalls, callsAfterTimeout);
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('stops polling after repeated consecutive poll errors', async () => {
    const prevFetch = globalThis.fetch;
    let pollCalls = 0;

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ reportId: 'rep-err-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      await withDom(async ({ container, mount }) => {
        await mount(
          React.createElement(GisAgentPanel, {
            pollIntervalMs: 10,
            pollTimeoutMs: 5000,
            maxPollErrors: 2,
            fetchReportStatus: async () => {
              pollCalls += 1;
              throw new Error('Firestore offline');
            },
          })
        );

        const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
        await act(async () => {
          setTextAreaValue(textarea, 'Check heritage overlay');
        });

        const executeBtn = findButtonByText(container, 'Execute');
        await act(async () => {
          executeBtn.click();
        });

        await act(async () => {
          await new Promise((r) => setTimeout(r, 80));
        });

        assert.strictEqual(pollCalls, 2);
        assert.ok(
          container.textContent?.includes('Stopped polling after repeated connection errors')
        );
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
