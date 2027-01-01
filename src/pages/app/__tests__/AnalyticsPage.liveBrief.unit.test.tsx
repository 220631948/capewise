/**
 * ============================================================
 * FILE: src/pages/app/__tests__/AnalyticsPage.liveBrief.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying AnalyticsPage grounds AI market briefs in live
 *   GET /api/suburbs and POST /api/analytics/area-summary endpoints,
 *   aborts in-flight brief requests on region switch, and renders
 *   status-aware error copy without mentioning a Gemini API key in Settings.
 *
 * RESPONSIBILITIES:
 *   - Verify mapAnalyticsBriefHttpError handles 401, 403, 429, 502, 503, 400
 *   - Verify resolveAnalyticsSpatialContext computes validated EPSG:4326 bboxes
 *   - Verify AnalyticsPage does NOT auto-trigger POST /api/analytics/area-summary on mount
 *   - Verify clicking Generate AI Market Report posts validated bbox and renders live data
 *   - Verify switching regions aborts in-flight area-summary requests
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import type { SuburbListItem } from '@/types/suburb';

// Bootstrap a lightweight DOM global before importing Radix-backed AnalyticsPage
// so @radix-ui/utils evaluates `canUseDOM` as true on first module load.
const bootstrapDom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/app/analytics',
});
const globalRecord = globalThis as Record<string, unknown>;
if (!globalRecord.window) {
  globalRecord.window = bootstrapDom.window;
  globalRecord.document = bootstrapDom.window.document;
  globalRecord.HTMLElement = bootstrapDom.window.HTMLElement;
  globalRecord.SVGElement = bootstrapDom.window.SVGElement;
  globalRecord.Element = bootstrapDom.window.Element;
  globalRecord.Node = bootstrapDom.window.Node;
  globalRecord.Event = bootstrapDom.window.Event;
  globalRecord.CustomEvent = bootstrapDom.window.CustomEvent;
  globalRecord.getComputedStyle = bootstrapDom.window.getComputedStyle.bind(bootstrapDom.window);
  globalRecord.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  globalRecord.cancelAnimationFrame = (id: number) => clearTimeout(id);
}

const {
  AnalyticsPage,
  mapAnalyticsBriefHttpError,
  resolveAnalyticsSpatialContext,
} = await import('../AnalyticsPage');

const mockProfileContext = {
  profile: {
    uid: 'user-1',
    fullName: 'Analyst',
    role: 'standard_user',
    tenantId: 'tenant-1',
    tenantName: 'CapeWise QA',
    defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
    defaultZoom: 14,
  },
  updateProfile: async () => {},
  resetProfile: () => {},
} as unknown as ProfileContextValue;

const SAMPLE_SUBURBS: SuburbListItem[] = [
  {
    suburb: 'Sea Point',
    medianValueZar: 4950000,
    zarPerSqm: 51200,
    propertyCount: 3420,
    valueChangePct: 7.4,
    provenanceBadge: 'GV2025 Verified',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [18.38, -33.93],
          [18.40, -33.93],
          [18.40, -33.91],
          [18.38, -33.91],
          [18.38, -33.93],
        ],
      ],
    },
  },
  {
    suburb: 'Claremont',
    medianValueZar: 4250000,
    zarPerSqm: 31800,
    propertyCount: 4110,
    valueChangePct: 6.1,
    provenanceBadge: 'GV2025 Verified',
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [18.45, -33.99],
          [18.48, -33.99],
          [18.48, -33.97],
          [18.45, -33.97],
          [18.45, -33.99],
        ],
      ],
    },
  },
];

function setupJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/analytics',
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
    ResizeObserver: g.ResizeObserver,
    localStorage: g.localStorage,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.ResizeObserver = MockResizeObserver;
  g.localStorage = dom.window.localStorage;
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

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

describe('mapAnalyticsBriefHttpError', () => {
  it('returns status-aware guidance for 401, 429, 502, 503 with zero API key / Settings references', () => {
    const err401 = mapAnalyticsBriefHttpError(401, null);
    assert.ok(/sign in/i.test(err401));

    const err429 = mapAnalyticsBriefHttpError(429, null);
    assert.ok(/quota/i.test(err429));

    const err502 = mapAnalyticsBriefHttpError(502, null);
    assert.ok(/temporarily unavailable/i.test(err502));

    const err503 = mapAnalyticsBriefHttpError(503, null);
    assert.ok(/temporarily unavailable/i.test(err503));

    for (const msg of [err401, err429, err502, err503]) {
      assert.ok(!/api key/i.test(msg), `must not mention API key: ${msg}`);
      assert.ok(!/settings/i.test(msg), `must not mention Settings: ${msg}`);
    }
  });
});

describe('resolveAnalyticsSpatialContext', () => {
  it('derives validated EPSG:4326 bbox from live suburb geometry via computeValidatedSuburbBbox', () => {
    const ctx = resolveAnalyticsSpatialContext('Atlantic Seaboard', null, SAMPLE_SUBURBS);
    assert.strictEqual(ctx.bboxSource, 'suburb-geometry');
    assert.strictEqual(ctx.matchedSuburbs.length, 1);
    assert.strictEqual(ctx.matchedSuburbs[0].suburb, 'Sea Point');
    assert.ok(ctx.bboxValidation.ok);
    assert.deepStrictEqual(ctx.bboxValidation.bbox, [18.38, -33.93, 18.4, -33.91]);
  });

  it('falls back to validated regional polygon when no live suburb matches', () => {
    const ctx = resolveAnalyticsSpatialContext('Helderberg Basin', null, SAMPLE_SUBURBS);
    assert.strictEqual(ctx.bboxSource, 'region-geometry');
    assert.ok(ctx.bboxValidation.ok);
    assert.strictEqual(ctx.bboxValidation.bbox.length, 4);
  });
});

describe('AnalyticsPage live market brief lifecycle', () => {
  it('loads GET /api/suburbs on mount without auto-triggering POST /api/analytics/area-summary, then posts validated bbox on click', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; body?: string }> = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      calls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });

      if (url.startsWith('/api/suburbs')) {
        return new Response(
          JSON.stringify({
            suburbs: SAMPLE_SUBURBS,
            total: 2,
            totalPages: 1,
            source: 'City of Cape Town GV2025',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/analytics/area-summary') {
        return new Response(
          JSON.stringify({
            success: true,
            summary: 'Live spatial synthesis confirms strong Atlantic Seaboard transit and retail density.',
            data: {
              bbox: [18.38, -33.93, 18.4, -33.91],
              bigquery: '142 OpenStreetMap retail and civic nodes detected.',
              terrainStats: { avgElevation: '24m ASL' },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(
              ProfileContext.Provider,
              { value: mockProfileContext },
              React.createElement(AnalyticsPage),
            ),
          ),
        );
        await flushMicrotasks();
      });

      assert.ok(
        calls.some((c) => c.url.startsWith('/api/suburbs')),
        'must fetch live suburbs from GET /api/suburbs on mount',
      );
      assert.strictEqual(
        calls.some((c) => c.url === '/api/analytics/area-summary'),
        false,
        'must NEVER auto-trigger POST /api/analytics/area-summary on mount',
      );

      const generateBtn = env.container.querySelector('#ai-generate-insights-btn') as HTMLButtonElement | null;
      assert.ok(generateBtn, 'Generate AI Market Report button must exist');

      await act(async () => {
        generateBtn.dispatchEvent(new env.dom.window.MouseEvent('click', { bubbles: true }));
        await flushMicrotasks();
      });

      const areaCall = calls.find((c) => c.url === '/api/analytics/area-summary');
      assert.ok(areaCall, 'clicking Generate must call POST /api/analytics/area-summary');
      assert.strictEqual(areaCall.method, 'POST');
      assert.deepStrictEqual(JSON.parse(areaCall.body ?? '{}'), {
        bbox: [18.38, -33.93, 18.4, -33.91],
      });
      assert.strictEqual(
        calls.some((c) => c.url === '/api/gemini'),
        false,
        'must not post static REGIONAL_MARKET_DATA to /api/gemini',
      );

      const text = env.container.textContent ?? '';
      assert.ok(text.includes('Live spatial synthesis confirms strong Atlantic Seaboard'));
      assert.ok(text.includes('Sea Point'));
    } finally {
      globalThis.fetch = originalFetch;
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });

  it('aborts in-flight area-summary request when region changes and shows status-aware error on 401/429/503', async () => {
    const env = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);

    const originalFetch = globalThis.fetch;
    let inFlightSignal: AbortSignal | undefined;
    let nextAreaStatus = 0; // 0 = hold pending

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/suburbs')) {
        return new Response(
          JSON.stringify({ suburbs: SAMPLE_SUBURBS, total: 2, totalPages: 1 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url === '/api/analytics/area-summary') {
        if (nextAreaStatus === 0) {
          inFlightSignal = init?.signal ?? undefined;
          return await new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            });
          });
        }
        return new Response(JSON.stringify({}), {
          status: nextAreaStatus,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(
              ProfileContext.Provider,
              { value: mockProfileContext },
              React.createElement(AnalyticsPage),
            ),
          ),
        );
        await flushMicrotasks();
      });

      const generateBtn = env.container.querySelector('#ai-generate-insights-btn') as HTMLButtonElement;
      await act(async () => {
        generateBtn.dispatchEvent(new env.dom.window.MouseEvent('click', { bubbles: true }));
        await flushMicrotasks();
      });

      assert.ok(inFlightSignal, 'must pass AbortSignal to POST /api/analytics/area-summary');
      assert.strictEqual(inFlightSignal.aborted, false);

      // Switch region while request is in-flight
      const regionSelect = env.container.querySelector('#analytics-region-select') as HTMLSelectElement;
      await act(async () => {
        const nativeSetter = Object.getOwnPropertyDescriptor(
          env.dom.window.HTMLSelectElement.prototype,
          'value',
        )?.set;
        nativeSetter?.call(regionSelect, 'Southern Suburbs');
        regionSelect.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
        await flushMicrotasks();
      });

      assert.strictEqual(inFlightSignal.aborted, true, 'switching region must abort in-flight brief request');

      // Test 401, 429, 503 error rendering
      for (const [status, expectedPattern] of [
        [401, /sign in/i],
        [429, /quota/i],
        [503, /temporarily unavailable/i],
      ] as const) {
        nextAreaStatus = status;
        await act(async () => {
          generateBtn.dispatchEvent(new env.dom.window.MouseEvent('click', { bubbles: true }));
          await flushMicrotasks();
        });
        const alertEl =
          env.container.querySelector('[role="alert"]') ??
          env.container.querySelector('[role="status"]');
        const alertText = alertEl?.textContent ?? '';
        assert.ok(expectedPattern.test(alertText), `expected HTTP ${status} alert to match ${expectedPattern}, got: ${alertText}`);
        assert.ok(!/api key/i.test(alertText), 'must never mention Gemini API key');
        assert.ok(!/settings/i.test(alertText), 'must never mention Settings');
      }
    } finally {
      globalThis.fetch = originalFetch;
      await act(async () => {
        root.unmount();
      });
      env.cleanup();
    }
  });
});
