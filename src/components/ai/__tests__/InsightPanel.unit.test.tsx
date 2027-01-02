/**
 * ============================================================
 * FILE: src/components/ai/__tests__/InsightPanel.unit.test.tsx
 * PURPOSE:
 *   Behavioral unit tests for AIStreamingText error/retry states and
 *   InsightPanel AbortController, request-sequence race guard, and
 *   aiProvider regeneration dependency.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { AIStreamingText } from '../AIStreamingText';
import { InsightPanel } from '../InsightPanel';
import { geminiService } from '@/services/geminiService';
import type { ParcelRecord } from '@/types/domain';

function setupJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/parcel/erf-1',
  });
  const g = globalThis as Record<string, unknown>;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('app')!,
    cleanup: () => {
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      dom.window.close();
    },
  };
}

describe('AIStreamingText error and retry handling', () => {
  it('shows inline error banner and retry button on early stream failure (no blank card, no completion footer)', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    let completed = false;
    let retried = 0;

    // eslint-disable-next-line require-yield
    async function* failingEarlyStream(): AsyncGenerator<string, void, unknown> {
      throw new Error('Upstream AI gateway unavailable');
    }

    try {
      await act(async () => {
        root.render(
          React.createElement(AIStreamingText, {
            streamGenerator: failingEarlyStream(),
            onComplete: () => {
              completed = true;
            },
            onRetry: () => {
              retried += 1;
            },
          }),
        );
      });

      const alert = env.container.querySelector('[role="alert"]');
      assert.ok(alert, 'must render role="alert" banner on early stream error');
      assert.ok(
        alert.textContent?.includes('Upstream AI gateway unavailable'),
        'must display the error message',
      );
      assert.ok(
        !env.container.textContent?.includes('AI-generated insight based on available data'),
        'must omit completion footer on error',
      );
      assert.strictEqual(completed, false, 'must not call onComplete on stream failure');

      const retryBtn = (Array.from(env.container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (b) => b.textContent?.includes('Retry'),
      );
      assert.ok(retryBtn, 'must render Retry button when onRetry is provided');

      await act(async () => {
        retryBtn.dispatchEvent(new env.dom.window.MouseEvent('click', { bubbles: true }));
      });
      assert.strictEqual(retried, 1, 'clicking Retry must invoke onRetry');
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('replaces completion footer with error banner and retry button on mid-stream failure', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    let completed = false;

    async function* failingMidStream(): AsyncGenerator<string, void, unknown> {
      yield 'Partial parcel analysis...';
      throw new Error('Connection reset mid-stream');
    }

    try {
      await act(async () => {
        root.render(
          React.createElement(AIStreamingText, {
            streamGenerator: failingMidStream(),
            onComplete: () => {
              completed = true;
            },
            onRetry: () => {},
          }),
        );
      });

      assert.ok(
        env.container.textContent?.includes('Partial parcel analysis...'),
        'must retain already streamed partial text',
      );
      const alert = env.container.querySelector('[role="alert"]');
      assert.ok(alert, 'must render role="alert" banner on mid-stream failure');
      assert.ok(alert.textContent?.includes('Connection reset mid-stream'));
      assert.ok(
        !env.container.textContent?.includes('AI-generated insight based on available data'),
        'must omit completion footer on truncated output',
      );
      assert.strictEqual(completed, false);
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });
});

describe('InsightPanel cancellation, race protection, and aiProvider updates', () => {
  it('aborts prior /api/maps/* fetches on parcel switch and prevents stale Parcel A responses from overwriting Parcel B', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    const prevFetch = globalThis.fetch;
    const prevStream = geminiService.streamParcelInsights;

    const signalsByParcel: Record<string, AbortSignal[]> = { A: [], B: [] };
    const resolversA: Array<(res: Response) => void> = [];
    const streamCalls: Array<{ parcelId: string; provider?: string }> = [];

    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      const body = String(init?.body ?? '');
      const isParcelA = body.includes('-33.91');
      const key = isParcelA ? 'A' : 'B';
      if (init?.signal) signalsByParcel[key].push(init.signal);

      if (isParcelA) {
        return new Promise<Response>((resolve) => {
          resolversA.push(resolve);
        });
      }
      return Promise.resolve(
        new Response(JSON.stringify({ results: [{ elevation: 42 }], places: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    }) as typeof fetch;

    geminiService.streamParcelInsights = (async function* (parcel, _context, opts) {
      streamCalls.push({ parcelId: String(parcel.id), provider: opts?.provider });
      yield `Insight for ${parcel.id} via ${opts?.provider ?? 'proxy'}`;
    }) as typeof geminiService.streamParcelInsights;

    const parcelA = {
      id: 'erf-A',
      erfNumber: '100',
      center: { lat: -33.91, lng: 18.41 },
    } as unknown as ParcelRecord;

    const parcelB = {
      id: 'erf-B',
      erfNumber: '200',
      center: { lat: -33.92, lng: 18.42 },
    } as unknown as ParcelRecord;

    try {
      await act(async () => {
        root.render(React.createElement(InsightPanel, { feature: parcelA }));
      });
      assert.strictEqual(signalsByParcel.A.length, 3, 'must issue 3 /api/maps/* fetches for Parcel A');
      assert.ok(signalsByParcel.A.every((s) => !s.aborted));

      // Switch to Parcel B before Parcel A's fetches settle
      await act(async () => {
        root.render(React.createElement(InsightPanel, { feature: parcelB }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 10));
      });

      assert.ok(
        signalsByParcel.A.every((s) => s.aborted),
        'all Parcel A /api/maps/* fetches must be aborted on parcel switch',
      );
      assert.ok(
        env.container.textContent?.includes('Insight for erf-B via proxy'),
        'Parcel B insight must render',
      );

      // Now resolve Parcel A's delayed fetches late -> must NOT overwrite Parcel B
      await act(async () => {
        for (const resolve of resolversA) {
          resolve(new Response(JSON.stringify({ results: [{ elevation: 99 }], places: [] }), { status: 200 }));
        }
        await new Promise((r) => setTimeout(r, 10));
      });

      assert.ok(
        env.container.textContent?.includes('Insight for erf-B via proxy'),
        'late Parcel A responses must not overwrite Parcel B stream',
      );
      assert.ok(
        !env.container.textContent?.includes('Insight for erf-A'),
        'Parcel A stream must never start after cancellation',
      );

      // Change aiProvider via AiProviderBadge dropdown -> must regenerate with updated provider
      const providerBtn = (Array.from(env.container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (b) => b.getAttribute('aria-haspopup') === 'listbox',
      );
      assert.ok(providerBtn, 'AiProviderBadge interactive button must be present');

      await act(async () => {
        providerBtn.dispatchEvent(new env.dom.window.MouseEvent('click', { bubbles: true }));
      });

      const firebaseOption = (Array.from(env.container.querySelectorAll('button[role="option"]')) as HTMLButtonElement[]).find(
        (b) => b.textContent?.includes('Firebase AI Logic'),
      );
      assert.ok(firebaseOption, 'Firebase AI Logic option must render in provider dropdown');

      await act(async () => {
        firebaseOption.dispatchEvent(new env.dom.window.MouseEvent('click', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 10));
      });

      assert.ok(
        streamCalls.length >= 2,
        'changing aiProvider must trigger stream regeneration',
      );
      assert.strictEqual(
        streamCalls[streamCalls.length - 1].provider,
        'firebase-ai',
        'regenerated stream must use the updated aiProvider',
      );
    } finally {
      globalThis.fetch = prevFetch;
      geminiService.streamParcelInsights = prevStream;
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('forwards AbortSignal to streamParcelInsights and aborts in-flight stream on parcel switch and unmount', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    const prevFetch = globalThis.fetch;
    const prevStream = geminiService.streamParcelInsights;

    const forwardedSignals: Array<{ parcelId: string; signal?: AbortSignal }> = [];

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ results: [{ elevation: 25 }], places: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    geminiService.streamParcelInsights = (async function* (parcel, _context, opts) {
      forwardedSignals.push({ parcelId: String(parcel.id), signal: opts?.signal });
      // Keep stream pending until aborted
      await new Promise<void>((resolve) => {
        if (opts?.signal?.aborted) {
          resolve();
          return;
        }
        opts?.signal?.addEventListener('abort', () => resolve(), { once: true });
      });
      if (opts?.signal?.aborted) return;
      yield `Insight for ${parcel.id}`;
    }) as typeof geminiService.streamParcelInsights;

    const parcelA = {
      id: 'erf-stream-A',
      erfNumber: '301',
      center: { lat: -33.91, lng: 18.41 },
    } as unknown as ParcelRecord;

    const parcelB = {
      id: 'erf-stream-B',
      erfNumber: '302',
      center: { lat: -33.92, lng: 18.42 },
    } as unknown as ParcelRecord;

    try {
      await act(async () => {
        root.render(React.createElement(InsightPanel, { feature: parcelA }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });

      assert.strictEqual(forwardedSignals.length, 1, 'Parcel A stream must have started');
      assert.strictEqual(forwardedSignals[0].parcelId, 'erf-stream-A');
      assert.ok(forwardedSignals[0].signal, 'InsightPanel must forward AbortSignal to streamParcelInsights');
      assert.strictEqual(forwardedSignals[0].signal!.aborted, false, 'Parcel A signal must start active');

      // Switch to Parcel B while Parcel A stream is active
      await act(async () => {
        root.render(React.createElement(InsightPanel, { feature: parcelB }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });

      assert.strictEqual(
        forwardedSignals[0].signal!.aborted,
        true,
        'Switching parcels must abort Parcel A stream signal',
      );
      assert.strictEqual(forwardedSignals.length, 2, 'Parcel B stream must have started');
      assert.strictEqual(forwardedSignals[1].parcelId, 'erf-stream-B');
      assert.ok(forwardedSignals[1].signal, 'Parcel B stream must receive AbortSignal');
      assert.strictEqual(forwardedSignals[1].signal!.aborted, false, 'Parcel B signal must be active');

      // Unmount InsightPanel while Parcel B stream is active
      await act(async () => {
        root.unmount();
      });

      assert.strictEqual(
        forwardedSignals[1].signal!.aborted,
        true,
        'Unmounting InsightPanel must abort the active stream signal',
      );
    } finally {
      globalThis.fetch = prevFetch;
      geminiService.streamParcelInsights = prevStream;
      env.cleanup();
    }
  });

  it('builds ragContext from ParcelRecord, renders GroundingCitationsBar, resets stale citations, and shows fallback indicator in local mode', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    const prevFetch = globalThis.fetch;
    const prevStream = geminiService.streamParcelInsights;
    const prevLocalStream = geminiService.streamLocalParcelInsights;

    const capturedRagContexts: Array<Record<string, unknown> | undefined> = [];
    let callIdx = 0;

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ results: [{ elevation: 30 }], places: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    geminiService.streamParcelInsights = (async function* (parcel, _context, opts) {
      callIdx += 1;
      capturedRagContexts.push(opts?.ragContext as Record<string, unknown> | undefined);
      if (parcel.id === 'erf-rag-A' && callIdx === 1) {
        opts?.onGroundingCitations?.([
          {
            type: 'bylaw',
            id: 'DMS-GR4-S40',
            source: 'CoCT DMS Item 40',
            title: 'General Residential Subzoning GR4',
          },
        ]);
      }
      yield `Grounded synthesis for ${parcel.id} (run ${callIdx})`;
    }) as typeof geminiService.streamParcelInsights;

    geminiService.streamLocalParcelInsights = (async function* (parcel) {
      yield `Local heuristic synthesis for ${parcel.id}`;
    }) as typeof geminiService.streamLocalParcelInsights;

    const parcelA = {
      id: 'erf-rag-A',
      erfNumber: '1042',
      suburb: 'Sea Point',
      zoning: 'GR4',
      center: { lat: -33.9145, lng: 18.3912 },
    } as unknown as ParcelRecord;

    const parcelB = {
      id: 'erf-rag-B',
      erfNumber: '2055',
      suburb: 'Claremont',
      zoning: 'SR1',
      center: { lat: -33.9801, lng: 18.4651 },
    } as unknown as ParcelRecord;

    try {
      await act(async () => {
        root.render(React.createElement(InsightPanel, { feature: parcelA }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      assert.strictEqual(capturedRagContexts.length, 1);
      assert.strictEqual(capturedRagContexts[0]?.erfNumber, '1042');
      assert.strictEqual(capturedRagContexts[0]?.suburb, 'Sea Point');
      assert.strictEqual(capturedRagContexts[0]?.currentZoning, 'GR4');
      assert.deepStrictEqual(capturedRagContexts[0]?.zoningCodes, ['GR4']);
      assert.deepStrictEqual(capturedRagContexts[0]?.center, [18.3912, -33.9145]);

      // GroundingCitationsBar renders for grounded Gemini response
      const citationBtn = env.container.querySelector(
        '[data-testid="grounding-citations-list"] button',
      ) as HTMLButtonElement;
      assert.ok(citationBtn, 'GroundingCitationsBar must render citation chip for grounded response');
      assert.ok(citationBtn.textContent?.includes('CoCT DMS Item 40'));

      await act(async () => {
        citationBtn.dispatchEvent(new env.dom.window.MouseEvent('click', { bubbles: true }));
      });
      const detail = env.container.querySelector('[data-testid="grounding-citation-detail"]');
      assert.ok(detail?.textContent?.includes('General Residential Subzoning GR4'));

      // Clicking Regenerate clears stale citations
      const regenBtn = env.container.querySelector(
        'button[aria-label="Regenerate Insight"]',
      ) as HTMLButtonElement;
      assert.ok(regenBtn, 'Regenerate button must be present');
      await act(async () => {
        regenBtn.dispatchEvent(new env.dom.window.MouseEvent('click', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 20));
      });
      assert.strictEqual(
        env.container.querySelector('[data-testid="grounding-citations-list"]'),
        null,
        'Stale citations must be cleared on regenerate when new run returns no citations',
      );

      // Switching to Parcel B builds fresh ragContext for Parcel B
      await act(async () => {
        root.render(React.createElement(InsightPanel, { feature: parcelB }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });
      assert.strictEqual(capturedRagContexts[capturedRagContexts.length - 1]?.erfNumber, '2055');
      assert.strictEqual(capturedRagContexts[capturedRagContexts.length - 1]?.suburb, 'Claremont');
      assert.deepStrictEqual(capturedRagContexts[capturedRagContexts.length - 1]?.zoningCodes, ['SR1']);

      // Switching engine to Local Heuristic displays deterministic fallback indicator
      const engineSelect = env.container.querySelector(
        '#insight-engine-select',
      ) as HTMLSelectElement;
      assert.ok(engineSelect, 'Engine select must be present');
      await act(async () => {
        const nativeSetter = Object.getOwnPropertyDescriptor(
          env.dom.window.HTMLSelectElement.prototype,
          'value',
        )?.set;
        nativeSetter?.call(engineSelect, 'local');
        engineSelect.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
        await new Promise((r) => setTimeout(r, 20));
      });

      const fallbackBanner = env.container.querySelector(
        '[data-testid="deterministic-fallback-indicator"]',
      );
      assert.ok(
        fallbackBanner,
        'GroundingCitationsBar must show deterministic fallback indicator in local heuristic mode',
      );
      assert.ok(env.container.textContent?.includes('Local heuristic synthesis for erf-rag-B'));
    } finally {
      globalThis.fetch = prevFetch;
      geminiService.streamParcelInsights = prevStream;
      geminiService.streamLocalParcelInsights = prevLocalStream;
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });
});
