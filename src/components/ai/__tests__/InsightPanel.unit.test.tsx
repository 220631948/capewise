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

  it('forwards modelled yearlyEnergyDcKwh, maxSunshineHoursPerYear, panelCapacityWatts, and imageryQuality to geminiService', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    const prevFetch = globalThis.fetch;
    const prevStream = geminiService.streamParcelInsights;
    let capturedContext: any = null;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/maps/solar')) {
        return new Response(
          JSON.stringify({
            imageryQuality: 'MEDIUM',
            solarPotential: {
              maxArrayPanelsCount: 20,
              maxArrayAreaMeters2: 40,
              maxSunshineHoursPerYear: 1920,
              carbonOffsetFactorKgPerMwh: 428.9,
              panelCapacityWatts: 450,
              solarPanelConfigs: [
                { panelsCount: 10, yearlyEnergyDcKwh: 7200 },
                { panelsCount: 20, yearlyEnergyDcKwh: 14600 },
              ],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ results: [{ elevation: 42 }], places: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    geminiService.streamParcelInsights = (async function* (_parcel, context) {
      capturedContext = context;
      yield 'Modelled solar insight';
    }) as typeof geminiService.streamParcelInsights;

    const parcel = {
      id: 'erf-solar',
      erfNumber: '300',
      center: { lat: -33.92, lng: 18.42 },
    } as unknown as ParcelRecord;

    try {
      await act(async () => {
        root.render(React.createElement(InsightPanel, { feature: parcel }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });

      assert.ok(capturedContext?.solarPotential, 'solarPotential must be forwarded');
      assert.equal(capturedContext.solarPotential.maxArrayPanelsCount, 20);
      assert.equal(capturedContext.solarPotential.maxArrayAreaMeters2, 40);
      assert.equal(capturedContext.solarPotential.maxSunshineHoursPerYear, 1920);
      assert.equal(capturedContext.solarPotential.panelCapacityWatts, 450);
      assert.equal(capturedContext.solarPotential.yearlyEnergyDcKwh, 14600);
      assert.equal(capturedContext.solarPotential.estimatedCapacityKw, 9.0);
      assert.equal(capturedContext.solarPotential.imageryQuality, 'MEDIUM');
    } finally {
      globalThis.fetch = prevFetch;
      geminiService.streamParcelInsights = prevStream;
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });
});
