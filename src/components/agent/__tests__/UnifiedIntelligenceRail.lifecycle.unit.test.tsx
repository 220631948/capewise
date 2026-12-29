/**
 * ============================================================
 * FILE: src/components/agent/__tests__/UnifiedIntelligenceRail.lifecycle.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying UnifiedIntelligenceRail run lifecycle states,
 *   fresh runId minting on resubmission and viewport changes, stop-and-rerun
 *   recovery, mid-stream network interruption Resume behavior, and terminal
 *   error cleanup.
 *
 * RESPONSIBILITIES:
 *   - Verify repeated preset clicks send distinct runIds with no lastEventId.
 *   - Verify viewportCenter changes send updated coordinates with a fresh runId.
 *   - Verify Stop clears resume identifiers and allows a clean rerun from run_start.
 *   - Verify mid-stream network drops preserve steps, evidence, and scratchpad
 *     features and offer Resume reusing runId + lastEventId (or falling back to
 *     a fresh run when viewportCenter changed).
 *   - Verify SSE error events clear resume identifiers for subsequent runs.
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite under src/components/agent/__tests__/ executed by node:test.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - react, react-dom/client, jsdom
 *   - @/components/agent/UnifiedIntelligenceRail
 *   - @/store/agentScratchpadStore, @/store/overlayRegistryStore
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Initial creation covering run lifecycle and stream resume.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { UnifiedIntelligenceRail } from '@/components/agent/UnifiedIntelligenceRail';
import { useAgentScratchpadStore } from '@/store/agentScratchpadStore';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import type { AgentStreamEvent } from '@/agent-core/types';

interface RecordedRequest {
  query: string;
  center?: { lng: number; lat: number };
  runId?: string;
  lastEventId?: number;
  signal?: AbortSignal;
}

function encodeSse(eventId: number, event: AgentStreamEvent): Uint8Array {
  return new TextEncoder().encode(
    `id: ${eventId}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`
  );
}

function createSseResponse(frames: Array<{ id: number; event: AgentStreamEvent }>): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) {
        controller.enqueue(encodeSse(frame.id, frame.event));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function makePlanEvents(runId: string, query: string, answer: string): Array<{ id: number; event: AgentStreamEvent }> {
  const now = '2026-12-25T10:00:00.000Z';
  return [
    {
      id: 1,
      event: {
        type: 'run_start',
        runId,
        traceId: 'trace-1',
        timestamp: now,
        plan: {
          intent: 'parcel_due_diligence',
          query,
          steps: [
            {
              stepId: 'step-1',
              toolName: 'flood_risk_check',
              input: {},
              rationale: 'Check flood risk near viewport center',
            },
            {
              stepId: 'step-2',
              toolName: 'zoning_lookup',
              input: {},
              rationale: 'Inspect municipal zoning',
            },
          ],
        },
      },
    },
    {
      id: 2,
      event: {
        type: 'step_start',
        runId,
        stepId: 'step-1',
        toolName: 'flood_risk_check',
        input: {},
        rationale: 'Check flood risk near viewport center',
        timestamp: now,
      },
    },
    {
      id: 3,
      event: {
        type: 'step_complete',
        runId,
        stepId: 'step-1',
        toolName: 'flood_risk_check',
        ok: true,
        durationMs: 42,
        evidenceCount: 1,
        timestamp: now,
        result: {
          content: [
            {
              type: 'json',
              data: {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: { name: 'Flood Probe' },
              },
            },
          ],
          evidence: [],
        },
      },
    },
    {
      id: 4,
      event: {
        type: 'evidence_captured',
        runId,
        stepId: 'step-1',
        timestamp: now,
        evidence: {
          id: `ev-${runId}-1`,
          source: 'CoCT Floodplain',
          sourceUrl: 'https://example.test/flood',
          toolName: 'flood_risk_check',
          capturedAt: now,
          geometryType: 'point',
          confidence: 'high',
          tier: 1,
          assertions: ['Outside 1:100 year flood line'],
        },
      },
    },
    {
      id: 5,
      event: {
        type: 'step_complete',
        runId,
        stepId: 'step-2',
        toolName: 'zoning_lookup',
        ok: true,
        durationMs: 31,
        evidenceCount: 0,
        timestamp: now,
      },
    },
    {
      id: 6,
      event: {
        type: 'done',
        runId,
        timestamp: now,
        result: {
          traceId: 'trace-1',
          plan: { intent: 'parcel_due_diligence', query, steps: [] },
          stepResults: [],
          answer,
          evidence: [],
          totalCostCent: 5,
          converged: true,
          badges: [],
        },
      },
    },
  ];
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

function findButtonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const buttons = Array.from(container.querySelectorAll('button'));
  const match = buttons.find((btn) => btn.textContent?.includes(text));
  assert.ok(match, `Expected button containing "${text}"`);
  return match;
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 15));
  });
}

describe('UnifiedIntelligenceRail run lifecycle', () => {
  beforeEach(() => {
    useOverlayRegistry.setState({ activeMajorOverlay: 'none' });
    useAgentScratchpadStore.getState().clearScratchpad();
  });

  it('clicking the same preset twice sends distinct runIds with no lastEventId and renders full results both times', async () => {
    const requests: RecordedRequest[] = [];
    const prevFetch = globalThis.fetch;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as RecordedRequest;
      requests.push({ ...parsed, signal: init?.signal ?? undefined });
      const callIdx = requests.length;
      return createSseResponse(
        makePlanEvents(parsed.runId ?? `run-${callIdx}`, parsed.query, `Answer run #${callIdx}`)
      );
    }) as typeof fetch;

    try {
      await withDom(async ({ container, mount }) => {
        await mount(
          React.createElement(UnifiedIntelligenceRail, {
            isOpen: true,
            onClose: () => {},
            viewportCenter: [18.4241, -33.9249],
          })
        );

        const presetBtn = findButtonByText(container, 'Full planning due diligence');
        await act(async () => {
          presetBtn.click();
        });
        await flushMicrotasks();

        assert.strictEqual(requests.length, 1);
        assert.strictEqual(requests[0].runId, undefined);
        assert.strictEqual(requests[0].lastEventId, undefined);
        assert.ok(container.textContent?.includes('Answer run #1'));
        assert.strictEqual(
          container.querySelector('aside')?.getAttribute('data-run-status'),
          'completed'
        );

        // Pan map to a new suburb and click the exact same preset again
        await mount(
          React.createElement(UnifiedIntelligenceRail, {
            isOpen: true,
            onClose: () => {},
            viewportCenter: [18.4712, -33.9815],
          })
        );

        const presetBtnAgain = findButtonByText(container, 'Full planning due diligence');
        await act(async () => {
          presetBtnAgain.click();
        });
        await flushMicrotasks();

        assert.strictEqual(requests.length, 2);
        assert.strictEqual(requests[1].runId, undefined);
        assert.strictEqual(requests[1].lastEventId, undefined);
        assert.deepStrictEqual(requests[1].center, { lng: 18.4712, lat: -33.9815 });
        assert.ok(container.textContent?.includes('Answer run #2'));
        assert.ok(container.textContent?.includes('Plan Execution Steps (2)'));
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('stopping a run via Stop and clicking Run again sends a fresh runId and renders all steps from run_start', async () => {
    const requests: RecordedRequest[] = [];
    const prevFetch = globalThis.fetch;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const parsed = JSON.parse(String(init?.body ?? '{}')) as RecordedRequest;
      if (url === '/api/agent/stream/cancel') {
        return new Response(JSON.stringify({ ok: true, runId: parsed.runId, status: 'canceled' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      requests.push({ ...parsed, signal: init?.signal ?? undefined });

      if (requests.length === 1) {
        // First run stays open after run_start until aborted
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            const frames = makePlanEvents(parsed.runId ?? 'run-1', parsed.query, 'Unused');
            controller.enqueue(encodeSse(frames[0].id, frames[0].event));
            init?.signal?.addEventListener('abort', () => {
              controller.error(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
            });
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      return createSseResponse(
        makePlanEvents(parsed.runId ?? 'run-2', parsed.query, 'Fresh answer after stop')
      );
    }) as typeof fetch;

    try {
      await withDom(async ({ container, mount }) => {
        await mount(
          React.createElement(UnifiedIntelligenceRail, {
            isOpen: true,
            onClose: () => {},
            viewportCenter: [18.4241, -33.9249],
          })
        );

        const presetBtn = findButtonByText(container, 'Heritage HPOZ');
        await act(async () => {
          presetBtn.click();
        });
        await flushMicrotasks();

        assert.strictEqual(
          container.querySelector('aside')?.getAttribute('data-run-status'),
          'running'
        );

        const stopBtn = findButtonByText(container, 'Stop');
        await act(async () => {
          stopBtn.click();
        });
        await flushMicrotasks();

        assert.strictEqual(requests[0].signal?.aborted, true);
        assert.strictEqual(
          container.querySelector('aside')?.getAttribute('data-run-status'),
          'canceled'
        );
        // Resume must NOT appear for user-canceled runs
        const buttonsAfterStop = Array.from(container.querySelectorAll('button')).map(
          (b) => b.textContent ?? ''
        );
        assert.ok(!buttonsAfterStop.some((t) => t.includes('Resume')));

        const runBtn = findButtonByText(container, 'Run');
        await act(async () => {
          runBtn.click();
        });
        await flushMicrotasks();

        assert.strictEqual(requests.length, 2);
        assert.strictEqual(requests[0].runId, undefined);
        assert.strictEqual(requests[1].runId, undefined);
        assert.strictEqual(requests[1].lastEventId, undefined);
        assert.ok(container.textContent?.includes('Fresh answer after stop'));
        assert.ok(container.textContent?.includes('Plan Execution Steps (2)'));
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('mid-stream network drop preserves prior steps, evidence, and scratchpad, and Resume reconnects with interrupted runId and lastEventId', async () => {
    const requests: RecordedRequest[] = [];
    const prevFetch = globalThis.fetch;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as RecordedRequest;
      requests.push({ ...parsed, signal: init?.signal ?? undefined });
      const allFrames = makePlanEvents(
        parsed.runId ?? 'run-net',
        parsed.query,
        'Completed after resume'
      );

      if (requests.length === 1) {
        // Emit events 1..4 then fail with a network error mid-stream
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            for (const frame of allFrames.slice(0, 4)) {
              controller.enqueue(encodeSse(frame.id, frame.event));
            }
            setTimeout(() => {
              controller.error(new TypeError('network connection lost'));
            }, 5);
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      // Replay only events after lastEventId (frames 5..6)
      const lastId = parsed.lastEventId ?? -1;
      const remaining = allFrames.filter((f) => f.id > lastId);
      return createSseResponse(remaining);
    }) as typeof fetch;

    try {
      await withDom(async ({ container, mount }) => {
        await mount(
          React.createElement(UnifiedIntelligenceRail, {
            isOpen: true,
            onClose: () => {},
            viewportCenter: [18.4241, -33.9249],
          })
        );

        const presetBtn = findButtonByText(container, 'Full planning due diligence');
        await act(async () => {
          presetBtn.click();
        });
        await flushMicrotasks();

        assert.strictEqual(
          container.querySelector('aside')?.getAttribute('data-run-status'),
          'interrupted'
        );
        // Prior steps, evidence, and scratchpad must be preserved
        assert.ok(container.textContent?.includes('Plan Execution Steps (2)'));
        assert.ok(container.textContent?.includes('Captured Evidence (1)'));
        assert.strictEqual(useAgentScratchpadStore.getState().features.features.length, 1);

        // Both Resume and Run controls should be visible
        const resumeBtn = findButtonByText(container, 'Resume');
        assert.ok(findButtonByText(container, 'Run'));

        await act(async () => {
          resumeBtn.click();
        });
        await flushMicrotasks();

        assert.strictEqual(requests.length, 2);
        assert.strictEqual(requests[0].runId, undefined);
        assert.strictEqual(requests[1].runId, 'run-net');
        assert.strictEqual(requests[1].lastEventId, 4);
        assert.strictEqual(
          container.querySelector('aside')?.getAttribute('data-run-status'),
          'completed'
        );
        assert.ok(container.textContent?.includes('Plan Execution Steps (2)'));
        assert.ok(container.textContent?.includes('Captured Evidence (1)'));
        assert.ok(container.textContent?.includes('Completed after resume'));
        assert.strictEqual(useAgentScratchpadStore.getState().features.features.length, 1);
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('clicking Resume after viewportCenter changes falls back to a fresh run with a new runId and no lastEventId', async () => {
    const requests: RecordedRequest[] = [];
    const prevFetch = globalThis.fetch;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as RecordedRequest;
      requests.push({ ...parsed, signal: init?.signal ?? undefined });
      const allFrames = makePlanEvents(
        parsed.runId ?? 'run-vp',
        parsed.query,
        `Fresh viewport answer #${requests.length}`
      );

      if (requests.length === 1) {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(encodeSse(allFrames[0].id, allFrames[0].event));
            setTimeout(() => {
              controller.error(new TypeError('socket hang up'));
            }, 5);
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }

      return createSseResponse(allFrames);
    }) as typeof fetch;

    try {
      await withDom(async ({ container, mount }) => {
        await mount(
          React.createElement(UnifiedIntelligenceRail, {
            isOpen: true,
            onClose: () => {},
            viewportCenter: [18.4241, -33.9249],
          })
        );

        const presetBtn = findButtonByText(container, 'Full planning due diligence');
        await act(async () => {
          presetBtn.click();
        });
        await flushMicrotasks();

        assert.strictEqual(
          container.querySelector('aside')?.getAttribute('data-run-status'),
          'interrupted'
        );

        // User pans map before clicking Resume
        await mount(
          React.createElement(UnifiedIntelligenceRail, {
            isOpen: true,
            onClose: () => {},
            viewportCenter: [18.6, -34.05],
          })
        );

        const resumeBtn = findButtonByText(container, 'Resume');
        await act(async () => {
          resumeBtn.click();
        });
        await flushMicrotasks();

        assert.strictEqual(requests.length, 2);
        assert.strictEqual(requests[0].runId, undefined);
        assert.strictEqual(requests[1].runId, undefined);
        assert.strictEqual(requests[1].lastEventId, undefined);
        assert.deepStrictEqual(requests[1].center, { lng: 18.6, lat: -34.05 });
        assert.ok(container.textContent?.includes('Fresh viewport answer #2'));
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('clears resume identifiers on SSE error so a subsequent Run starts fresh', async () => {
    const requests: RecordedRequest[] = [];
    const prevFetch = globalThis.fetch;

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as RecordedRequest;
      requests.push({ ...parsed, signal: init?.signal ?? undefined });

      if (requests.length === 1) {
        return createSseResponse([
          {
            id: 1,
            event: {
              type: 'error',
              runId: parsed.runId ?? 'run-err',
              message: 'Upstream planner timeout',
              timestamp: '2026-12-25T10:00:00.000Z',
            },
          },
        ]);
      }

      return createSseResponse(
        makePlanEvents(parsed.runId ?? 'run-ok', parsed.query, 'Recovered fresh run')
      );
    }) as typeof fetch;

    try {
      await withDom(async ({ container, mount }) => {
        await mount(
          React.createElement(UnifiedIntelligenceRail, {
            isOpen: true,
            onClose: () => {},
          })
        );

        const presetBtn = findButtonByText(container, '500m buffer');
        await act(async () => {
          presetBtn.click();
        });
        await flushMicrotasks();

        assert.strictEqual(
          container.querySelector('aside')?.getAttribute('data-run-status'),
          'errored'
        );
        assert.ok(container.textContent?.includes('Error: Upstream planner timeout'));

        const runBtn = findButtonByText(container, 'Run');
        await act(async () => {
          runBtn.click();
        });
        await flushMicrotasks();

        assert.strictEqual(requests.length, 2);
        assert.strictEqual(requests[0].runId, undefined);
        assert.strictEqual(requests[1].runId, undefined);
        assert.strictEqual(requests[1].lastEventId, undefined);
        assert.ok(container.textContent?.includes('Recovered fresh run'));
      });
    } finally {
      globalThis.fetch = prevFetch;
    }
  });
});
