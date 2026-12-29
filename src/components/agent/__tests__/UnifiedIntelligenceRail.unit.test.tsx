/**
 * ============================================================
 * FILE: src/components/agent/__tests__/UnifiedIntelligenceRail.unit.test.tsx
 * PURPOSE:
 *   Unit tests for UnifiedIntelligenceRail covering:
 *   - Repeated preset submissions after viewportCenter changes mint fresh runIds,
 *     pass mode: 'run' and updated center, and render full results.
 *   - Explicit mid-stream resumption (mode: 'resume') preserves partial steps and
 *     evidence across a network interruption and completes cleanly.
 *   - Clicking Stop aborts the client fetch AbortSignal and invokes
 *     POST /api/agent/stream/cancel with the active runId.
 *
 * RESPONSIBILITIES:
 *   - Render UnifiedIntelligenceRail in JSDOM with mocked fetch SSE streams.
 *   - Assert request payloads, rendered steps/answers, and cancel calls.
 *
 * ARCHITECTURE ROLE:
 *   Client unit test suite for UnifiedIntelligenceRail streaming lifecycle.
 *
 * KEY ELEMENTS:
 *   - sseResponse helper
 *   - withDom JSDOM mount helper
 *   - UnifiedIntelligenceRail unit tests via node:test + node:assert/strict
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/client, jsdom
 *   - @/components/agent/UnifiedIntelligenceRail
 *   - @/store/agentScratchpadStore, @/store/overlayRegistryStore
 *
 * DATA FLOW:
 *   Input: User clicks on presets, Resume Stream, and Stop buttons.
 *   Output: Verified fetch calls and DOM state assertions.
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Initial creation covering fresh resubmission, explicit resume,
 *     and server-side cancel propagation.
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

function makeSseStream(
  frames: Array<{ id?: number; event: AgentStreamEvent }>,
  options: { failAfterFrames?: Error } = {}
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
        if (!options.failAfterFrames) {
          controller.close();
        }
        return;
      }
      if (options.failAfterFrames) {
        controller.error(options.failAfterFrames);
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
  }
}

describe('UnifiedIntelligenceRail streaming lifecycle', () => {
  beforeEach(() => {
    useAgentScratchpadStore.getState().clearScratchpad();
    useOverlayRegistry.getState().setActiveMajorOverlay('none');
  });

  it('starts fresh runs without client runId after panning viewportCenter and renders full results', async () => {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      calls.push({ url, body });

      const serverRunId = `server-run-${calls.length}`;
      const center = body.center as { lng: number; lat: number } | undefined;
      const label = center ? `${center.lng.toFixed(4)}, ${center.lat.toFixed(4)}` : 'unknown';
      const ts = new Date().toISOString();

      const stream = makeSseStream([
        {
          id: 1,
          event: {
            type: 'run_start',
            runId: serverRunId,
            traceId: 'trace-1',
            plan: {
              intent: 'parcel_due_diligence',
              query: String(body.query),
              steps: [
                {
                  stepId: '1',
                  toolName: 'flood_risk',
                  input: {},
                  rationale: `Assess flood risk at ${label}`,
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
            runId: serverRunId,
            stepId: '1',
            toolName: 'flood_risk',
            ok: true,
            durationMs: 12,
            evidenceCount: 0,
            timestamp: ts,
          },
        },
        {
          id: 3,
          event: {
            type: 'done',
            runId: serverRunId,
            result: {
              traceId: 'trace-1',
              plan: { intent: 'parcel_due_diligence', query: String(body.query), steps: [] },
              stepResults: [],
              answer: `Full due diligence complete for ${label}`,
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
        headers: {
          'Content-Type': 'text/event-stream',
          'X-Agent-Run-Id': serverRunId,
        },
      });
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

        const firstPresetBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Full planning due diligence')
        );
        assert.ok(firstPresetBtn, 'Expected first preset button');

        await act(async () => {
          firstPresetBtn.click();
          await new Promise((r) => setTimeout(r, 20));
        });

        assert.ok(container.textContent?.includes('Full due diligence complete for 18.4241, -33.9249'));

        // Pan the map to a new viewportCenter and click the SAME preset again
        await mount(
          React.createElement(UnifiedIntelligenceRail, {
            isOpen: true,
            onClose: () => {},
            viewportCenter: [18.5105, -33.9752],
          })
        );

        await act(async () => {
          firstPresetBtn.click();
          await new Promise((r) => setTimeout(r, 20));
        });

        assert.equal(calls.length, 2);
        assert.equal(calls[0].body.mode, 'run');
        assert.equal(calls[1].body.mode, 'run');
        assert.equal(calls[0].body.runId, undefined, 'Fresh run should let server assign runId');
        assert.equal(calls[1].body.runId, undefined, 'Repeated fresh run should omit runId');
        assert.deepEqual(calls[1].body.center, { lng: 18.5105, lat: -33.9752 });
        assert.ok(
          container.textContent?.includes('Full due diligence complete for 18.5105, -33.9752'),
          'Panel must render full results for the new viewport center'
        );
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('preserves steps on explicit mid-stream network resume and completes via mode: resume', async () => {
    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      calls.push({ url, body });
      const ts = new Date().toISOString();

      if (calls.length === 1) {
        const serverRunId = 'server-assigned-resume-id';
        // First request emits run_start + step 1 then drops connection mid-stream
        const stream = makeSseStream(
          [
            {
              id: 1,
              event: {
                type: 'run_start',
                runId: serverRunId,
                traceId: 'trace-r',
                plan: {
                  intent: 'heritage_status',
                  query: String(body.query),
                  steps: [
                    {
                      stepId: '1',
                      toolName: 'heritage_lookup',
                      input: {},
                      rationale: 'Check HPOZ heritage overlay',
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
                runId: serverRunId,
                stepId: '1',
                toolName: 'heritage_lookup',
                ok: true,
                durationMs: 18,
                evidenceCount: 0,
                timestamp: ts,
              },
            },
          ],
          { failAfterFrames: new Error('Network connection lost') }
        );
        return new Response(stream, {
          status: 200,
          headers: {
            'Content-Type': 'text/event-stream',
            'X-Agent-Run-Id': serverRunId,
          },
        });
      }

      // Second request (explicit resume) returns only the final done event
      const stream = makeSseStream([
        {
          id: 3,
          event: {
            type: 'done',
            runId: String(body.runId),
            result: {
              traceId: 'trace-r',
              plan: { intent: 'heritage_status', query: String(body.query), steps: [] },
              stepResults: [],
              answer: 'Resumed heritage check completed successfully',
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
            viewportCenter: [18.4241, -33.9249],
          })
        );

        const heritagePreset = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Heritage HPOZ')
        );
        assert.ok(heritagePreset);

        await act(async () => {
          heritagePreset.click();
          await new Promise((r) => setTimeout(r, 30));
        });

        assert.ok(container.textContent?.includes('heritage_lookup'), 'Partial step should be visible');
        const resumeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Resume Stream')
        );
        assert.ok(resumeBtn, 'Resume Stream button should appear after mid-stream network error');

        await act(async () => {
          resumeBtn.click();
          await new Promise((r) => setTimeout(r, 30));
        });

        assert.equal(calls.length, 2);
        assert.equal(calls[0].body.runId, undefined);
        assert.equal(calls[1].body.mode, 'resume');
        assert.equal(calls[1].body.runId, 'server-assigned-resume-id');
        assert.equal(calls[1].body.lastEventId, 2);
        assert.ok(
          container.textContent?.includes('heritage_lookup'),
          'Existing step must be preserved during resume'
        );
        assert.ok(
          container.textContent?.includes('Resumed heritage check completed successfully'),
          'Final answer from resumed stream must render'
        );
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('aborts client stream and calls POST /api/agent/stream/cancel on Stop', async () => {
    const originalFetch = globalThis.fetch;
    let streamSignal: AbortSignal | undefined;
    const cancelCalls: Array<Record<string, unknown>> = [];
    let activeRunId = '';

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;

      if (url === '/api/agent/stream/cancel') {
        cancelCalls.push(body);
        return new Response(JSON.stringify({ ok: true, runId: body.runId, status: 'canceled' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      activeRunId = 'server-cancel-run-id';
      streamSignal = init?.signal ?? undefined;

      // Return an open stream that never closes until aborted
      const stream = new ReadableStream<Uint8Array>({
        start() {
          // Stay open
        },
      });
      return new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': 'text/event-stream',
          'X-Agent-Run-Id': activeRunId,
        },
      });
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

        const presetBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Full planning due diligence')
        );
        assert.ok(presetBtn);

        await act(async () => {
          presetBtn.click();
          await new Promise((r) => setTimeout(r, 20));
        });

        const stopBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Stop')
        );
        assert.ok(stopBtn, 'Stop button should be visible while running');

        await act(async () => {
          stopBtn.click();
          await new Promise((r) => setTimeout(r, 20));
        });

        assert.ok(streamSignal?.aborted, 'Client fetch AbortSignal must be aborted on Stop');
        assert.equal(cancelCalls.length, 1, 'POST /api/agent/stream/cancel must be called once');
        assert.equal(cancelCalls[0].runId, activeRunId);
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('surfaces structured JSON error messages from non-2xx HTTP responses (e.g. 429/413)', async () => {
    const originalFetch = globalThis.fetch;

    globalThis.fetch = (async () => {
      return new Response(
        JSON.stringify({
          error: 'Too many active agent runs for this user. Please wait and retry.',
          code: 'CAPACITY_EXCEEDED',
        }),
        {
          status: 429,
          statusText: 'Too Many Requests',
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': '15',
          },
        }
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

        const presetBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Full planning due diligence')
        );
        assert.ok(presetBtn);

        await act(async () => {
          presetBtn.click();
          await new Promise((r) => setTimeout(r, 20));
        });

        assert.equal(
          container.querySelector('aside')?.getAttribute('data-run-status'),
          'errored'
        );
        assert.ok(
          container.textContent?.includes(
            'Error: Too many active agent runs for this user. Please wait and retry.'
          ),
          'UI must display the structured JSON error message from non-2xx responses'
        );
      });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
