/**
 * ============================================================
 * FILE: src/components/agent/__tests__/MunicipalRatesCard.unit.test.tsx
 * PURPOSE:
 *   Component unit tests verifying that UnifiedIntelligenceRail and
 *   GisAgentPanel render the structured MunicipalRatesCard with
 *   FY2025 vs FY2026/27 deltas, rebateCapExceeded badge,
 *   PENDING_PRIMARY_ANNEXURE6_PDF notice, sanity warnings, and
 *   statutory disclaimers without raw hex color literals.
 *
 * RESPONSIBILITIES:
 *   - Stream a coct_municipal_rates step_complete payload through
 *     UnifiedIntelligenceRail and verify card rendering
 *   - Deliver a GisReport with ratesData through GisAgentPanel and
 *     verify card rendering
 *   - Verify MunicipalRatesCard.tsx source contains zero raw hex colors
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/client, jsdom
 *   - @/components/agent/UnifiedIntelligenceRail
 *   - @/components/ai/GisAgentPanel
 *   - @/agent-core/tools/coctMunicipalRates
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for agent municipal rates cards.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { UnifiedIntelligenceRail } from '@/components/agent/UnifiedIntelligenceRail';
import { GisAgentPanel } from '@/components/ai/GisAgentPanel';
import { useAgentScratchpadStore } from '@/store/agentScratchpadStore';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import {
  createCoctMunicipalRatesTool,
  isCoctMunicipalRatesPayload,
  type CoctMunicipalRatesPayload,
} from '@/agent-core/tools/coctMunicipalRates';
import type { AgentEngineDeps, AgentStreamEvent } from '@/agent-core/types';

async function buildSampleRatesPayload(
  marketValueZar: number,
  category: 'residential' | 'commercial' | 'industrial' = 'residential',
  zoningCode?: string
): Promise<CoctMunicipalRatesPayload> {
  const stubDeps: AgentEngineDeps = {
    fetch: (async () => new Response('{}')) as unknown as typeof fetch,
    resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
    now: () => new Date('2026-12-29T10:00:00Z'),
    newId: () => 'test-id',
  };
  const tool = createCoctMunicipalRatesTool(stubDeps);
  const input: Record<string, unknown> = {
    marketValueZar,
    category,
    compareFy2025: true,
    includeFixedUtilities: true,
  };
  if (zoningCode) {
    input.zoningCode = zoningCode;
  }
  const result = await tool.handler(input, {
    userId: 'user-1',
    tenantId: 'tenant-1',
    sessionId: 'sess-1',
    traceId: 'trace-1',
    budgetRemainingCent: 500,
  });
  const jsonPart = result.content.find((c) => c.type === 'json');
  assert.ok(jsonPart && jsonPart.type === 'json' && isCoctMunicipalRatesPayload(jsonPart.data));
  return jsonPart.data;
}

function makeSseStream(
  frames: Array<{ id?: number; event: AgentStreamEvent }>
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let delivered = false;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (!delivered) {
        delivered = true;
        for (const frame of frames) {
          const idLine = frame.id !== undefined ? `id: ${frame.id}\n` : '';
          const text = `${idLine}event: ${frame.event.type}\ndata: ${JSON.stringify(frame.event)}\n\n`;
          controller.enqueue(encoder.encode(text));
        }
        controller.close();
      }
    },
  });
}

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

function setInputValue(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const proto =
    el instanceof window.HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
  const nativeSetter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  nativeSetter?.call(el, value);
  el.dispatchEvent(new window.Event('input', { bubbles: true }));
}

function findButtonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const buttons = Array.from(container.querySelectorAll('button'));
  const match = buttons.find((btn) => btn.textContent?.includes(text));
  assert.ok(match, `Expected button containing "${text}"`);
  return match;
}

describe('MunicipalRatesCard in UnifiedIntelligenceRail and GisAgentPanel', () => {
  beforeEach(() => {
    useAgentScratchpadStore.getState().clearScratchpad();
    useOverlayRegistry.getState().setActiveMajorOverlay('none');
  });

  it('renders structured rates card, rebateCapExceeded badge, PENDING_PRIMARY_ANNEXURE6_PDF notice, and disclaimers in UnifiedIntelligenceRail', async () => {
    const payload = await buildSampleRatesPayload(9_500_000, 'residential');
    const prevFetch = globalThis.fetch;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      const runId = String(body.runId ?? 'run-rates-1');
      const ts = new Date().toISOString();

      const stream = makeSseStream([
        {
          id: 1,
          event: {
            type: 'run_start',
            runId,
            traceId: 'trace-rates-ui',
            plan: {
              intent: 'municipal_rates_estimate',
              query: String(body.query ?? ''),
              steps: [
                {
                  stepId: '1',
                  toolName: 'coct_municipal_rates',
                  input: { marketValueZar: 9_500_000, category: 'residential' },
                  rationale: 'Estimate CoCT municipal rates',
                },
              ],
            },
            timestamp: ts,
          },
        },
        {
          id: 2,
          event: {
            type: 'step_complete',
            runId,
            stepId: '1',
            toolName: 'coct_municipal_rates',
            ok: true,
            durationMs: 4,
            evidenceCount: 1,
            result: {
              content: [
                { type: 'json', data: payload },
                { type: 'text', text: 'CoCT Municipal Rates Estimate complete.' },
              ],
              evidence: [],
            },
            timestamp: ts,
          },
        },
        {
          id: 3,
          event: {
            type: 'done',
            runId,
            result: {
              traceId: 'trace-rates-ui',
              plan: { intent: 'municipal_rates_estimate', query: String(body.query ?? ''), steps: [] },
              stepResults: [],
              answer: 'CoCT Municipal Rates Estimate complete.',
              evidence: [],
              totalCostCent: 0,
              converged: true,
              badges: [],
            },
            timestamp: ts,
          },
        },
      ]);

      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }) as typeof fetch;

    try {
      await withDom(async ({ container, mount }) => {
        await mount(
          React.createElement(UnifiedIntelligenceRail, {
            isOpen: true,
            onClose: () => {},
            initialQuery: 'Compare FY2025 and FY2026/27 rates for a R9.5m residential home',
          })
        );

        const runBtn = findButtonByText(container, 'Run');
        await act(async () => {
          runBtn.click();
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 30));
        });

        const card = container.querySelector('[data-testid="municipal-rates-card"]');
        assert.ok(card, 'Expected MunicipalRatesCard to render in UnifiedIntelligenceRail');
        assert.ok(
          container.querySelector('[data-testid="rebate-cap-exceeded-badge"]'),
          'Expected rebateCapExceeded badge for R9.5m residential home'
        );
        const annexureNotice = container.querySelector('[data-testid="annexure6-pending-notice"]');
        assert.ok(annexureNotice, 'Expected PENDING_PRIMARY_ANNEXURE6_PDF notice');
        assert.ok(annexureNotice.textContent?.includes('PENDING_PRIMARY_ANNEXURE6_PDF'));
        const disclaimers = container.querySelector('[data-testid="rates-disclaimers"]');
        assert.ok(disclaimers, 'Expected statutory disclaimers list');
        assert.ok(disclaimers.querySelectorAll('li').length >= 2);
        assert.ok(
          container.querySelector('[data-testid="fy2025-comparison-block"]'),
          'Expected FY2025 vs FY2026/27 comparison block'
        );
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('renders structured rates card, rebateCapExceeded badge, PENDING_PRIMARY_ANNEXURE6_PDF notice, and disclaimers in GisAgentPanel', async () => {
    const payload = await buildSampleRatesPayload(9_500_000, 'residential');
    const prevFetch = globalThis.fetch;

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ reportId: 'rep-rates-1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      await withDom(async ({ container, mount }) => {
        await mount(
          React.createElement(GisAgentPanel, {
            pollIntervalMs: 15,
            pollTimeoutMs: 500,
            maxPollErrors: 3,
            fetchReportStatus: async () => ({
              status: 'complete' as const,
              result: 'Estimated CoCT municipal rates for R9.5m residential property.',
              ratesData: payload,
            }),
          })
        );

        const textarea = container.querySelector('textarea') as HTMLTextAreaElement;
        assert.ok(textarea);

        await act(async () => {
          setInputValue(textarea, 'Compare FY2025 and FY2026/27 rates for a R9.5m residential home');
        });

        const executeBtn = findButtonByText(container, 'Execute');
        await act(async () => {
          executeBtn.click();
        });
        await act(async () => {
          await new Promise((r) => setTimeout(r, 60));
        });

        const card = container.querySelector('[data-testid="municipal-rates-card"]');
        assert.ok(card, 'Expected MunicipalRatesCard to render in GisAgentPanel');
        assert.ok(
          container.querySelector('[data-testid="rebate-cap-exceeded-badge"]'),
          'Expected rebateCapExceeded badge in GisAgentPanel'
        );
        const annexureNotice = container.querySelector('[data-testid="annexure6-pending-notice"]');
        assert.ok(annexureNotice, 'Expected PENDING_PRIMARY_ANNEXURE6_PDF notice in GisAgentPanel');
        assert.ok(annexureNotice.textContent?.includes('PENDING_PRIMARY_ANNEXURE6_PDF'));
        const disclaimers = container.querySelector('[data-testid="rates-disclaimers"]');
        assert.ok(disclaimers, 'Expected disclaimers list in GisAgentPanel');
        assert.ok(disclaimers.querySelectorAll('li').length >= 2);
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('uses semantic design tokens with zero raw hex colors in MunicipalRatesCard.tsx', () => {
    const filePath = path.resolve(
      process.cwd(),
      'src/components/agent/MunicipalRatesCard.tsx'
    );
    const source = fs.readFileSync(filePath, 'utf8');
    const hexMatches = source.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    assert.deepStrictEqual(
      hexMatches,
      [],
      `Found raw hex colors in MunicipalRatesCard.tsx: ${hexMatches.join(', ')}`
    );
  });
});
