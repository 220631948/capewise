/**
 * ============================================================
 * FILE: src/pages/app/__tests__/AreaDetailPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for AreaDetailPage Compare handoff (clean displayAreaName
 *   and slim hydrated GV2025 payload without geometry), /api/suburbs HTTP
 *   502/504/429 and network error recovery with Retry, HTTP 200 not-found
 *   gating without the stale DEMO banner, and five live-backed tabs.
 *
 * RESPONSIBILITIES:
 *   - Verify multi-word suburbs (camps-bay-ext-2, bo-kaap) pass clean
 *     displayAreaName and slim hydrated GV2025 data to CompareContext
 *   - Verify HTTP 502, 504, 429, and network rejections render an accessible
 *     role="alert" error banner with a 44px Retry button and not Area not found
 *   - Verify clicking Retry re-fetches /api/suburbs and hydrates on recovery
 *   - Verify HTTP 200 empty match renders Area not found without DEMO banner
 *   - Verify exactly five live-backed tabs render without static placeholders
 *
 * ARCHITECTURE ROLE:
 *   Behavioral unit test suite for AreaDetailPage (JSDOM + React 19 + node:test).
 *
 * KEY ELEMENTS:
 *   - renderAreaDetailPage helper with JSDOM + Radix polyfills
 *   - CompareObserver capturing CompareContext items
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-router
 *   - @/contexts/CompareContext, @/contexts/ConnectionHealthContext, @/contexts/AuthContext
 *   - @/pages/app/AreaDetailPage (dynamically imported post-JSDOM for Radix)
 *
 * DATA FLOW:
 *   Input: mocked global fetch responses for /api/suburbs + route :areaId
 *   Output: DOM assertions and CompareContext item assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation covering Compare handoff, error recovery,
 *     and tab cleanup acceptance criteria.
 *
 * AI AGENT NOTES:
 *   - Always install JSDOM globals before dynamically importing AreaDetailPage
 *     so Radix Tabs initializes with canUseDOM === true.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { CompareItem } from '@/contexts/CompareContext';

interface RenderHarness {
  container: HTMLElement;
  getCompareItems: () => CompareItem[];
  cleanup: () => Promise<void>;
}

const SAMPLE_POLYGON = {
  type: 'Polygon' as const,
  coordinates: [
    [
      [18.377, -33.951],
      [18.382, -33.951],
      [18.382, -33.956],
      [18.377, -33.956],
      [18.377, -33.951],
    ],
  ],
};

function makeJsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  } as unknown as Response;
}

async function flushMicrotasks(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
}

async function renderAreaDetailPage(
  routePath: string,
  fetchMock: typeof globalThis.fetch
): Promise<RenderHarness> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `http://localhost${routePath}`,
  });

  const globals = globalThis as Record<string, unknown>;
  const savedKeys = [
    'window',
    'document',
    'Element',
    'HTMLElement',
    'SVGElement',
    'Node',
    'NodeFilter',
    'Event',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'localStorage',
    'fetch',
    'IS_REACT_ACT_ENVIRONMENT',
  ];
  const prevValues: Record<string, unknown> = {};
  for (const key of savedKeys) {
    prevValues[key] = globals[key];
  }

  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);

  (dom.window as unknown as Record<string, unknown>).requestAnimationFrame = raf;
  (dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = caf;

  globals.window = dom.window;
  globals.document = dom.window.document;
  globals.Element = dom.window.Element;
  globals.HTMLElement = dom.window.HTMLElement;
  globals.SVGElement = dom.window.SVGElement;
  globals.Node = dom.window.Node;
  globals.NodeFilter = dom.window.NodeFilter;
  globals.Event = dom.window.Event;
  globals.CustomEvent = dom.window.CustomEvent;
  globals.MouseEvent = dom.window.MouseEvent;
  globals.KeyboardEvent = dom.window.KeyboardEvent;
  globals.MutationObserver = dom.window.MutationObserver;
  globals.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  globals.requestAnimationFrame = raf;
  globals.cancelAnimationFrame = caf;
  globals.localStorage = dom.window.localStorage;
  globals.fetch = fetchMock;
  globals.IS_REACT_ACT_ENVIRONMENT = true;

  dom.window.localStorage.clear();

  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter, Routes, Route } = await import('react-router');
  const { CompareProvider, useCompareState } = await import('@/contexts/CompareContext');
  const { ConnectionHealthProvider } = await import('@/contexts/ConnectionHealthContext');
  const { AuthProvider } = await import('@/contexts/AuthContext');
  const { WorkspaceProvider } = await import('@/contexts/WorkspaceContext');
  const { EnvironmentalProvider } = await import('@/contexts/EnvironmentalContext');
  const { AreaDetailPage } = await import('@/pages/app/AreaDetailPage');

  let latestCompareItems: CompareItem[] = [];
  const CompareObserver = () => {
    const { compareItems } = useCompareState();
    latestCompareItems = compareItems;
    return null;
  };

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  await act(async () => {
    root.render(
      React.createElement(
        AuthProvider,
        null,
        React.createElement(
          WorkspaceProvider,
          null,
          React.createElement(
            EnvironmentalProvider,
            null,
            React.createElement(
              ConnectionHealthProvider,
              null,
              React.createElement(
                CompareProvider,
                { autoHydrate: false },
                React.createElement(CompareObserver),
                React.createElement(
                  MemoryRouter,
                  { initialEntries: [routePath] },
                  React.createElement(
                    Routes,
                    null,
                    React.createElement(Route, {
                      path: '/app/areas/:areaId',
                      element: React.createElement(AreaDetailPage),
                    })
                  )
                )
              )
            )
          )
        )
      )
    );
  });

  await flushMicrotasks();

  return {
    container,
    getCompareItems: () => latestCompareItems,
    cleanup: async () => {
      await act(async () => {
        root.unmount();
      });
      for (const key of savedKeys) {
        globals[key] = prevValues[key];
      }
      dom.window.close();
    },
  };
}

describe('AreaDetailPage Compare handoff, error recovery, and live-backed tabs', () => {
  it('passes clean displayAreaName and slim hydrated GV2025 data (without geometry) to CompareContext for multi-word suburbs', async () => {
    const fetchMock = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/suburbs')) {
        return makeJsonResponse({
          suburbs: [
            {
              suburb: 'CAMPS BAY EXT 2',
              medianValueZar: 14_250_000,
              zarPerSqm: 28_500,
              propertyCount: 312,
              valueChangePct: 12.4,
              provenanceBadge: 'GV2025',
              geometry: SAMPLE_POLYGON,
            },
          ],
          source: 'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)',
        });
      }
      return makeJsonResponse({}, 404);
    }) as typeof globalThis.fetch;

    const harness = await renderAreaDetailPage('/app/areas/camps-bay-ext-2', fetchMock);
    try {
      const compareBtn = (Array.from(harness.container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (btn) => btn.textContent?.trim() === 'Compare'
      );
      assert.ok(compareBtn, 'must render Compare button');

      await act(async () => {
        compareBtn!.click();
      });

      const items = harness.getCompareItems();
      assert.strictEqual(items.length, 1);
      assert.strictEqual(items[0].id, 'camps-bay-ext-2');
      assert.strictEqual(items[0].type, 'area');
      assert.strictEqual(items[0].title, 'CAMPS BAY EXT 2');
      assert.strictEqual(items[0].title.includes('-'), false, 'must not contain stray hyphens');
      assert.ok(items[0].data, 'must include hydrated slim data payload');
      assert.strictEqual(items[0].data.suburb, 'CAMPS BAY EXT 2');
      assert.strictEqual(items[0].data.municipality, 'City of Cape Town');
      assert.strictEqual(items[0].data.valuationZar, 14_250_000);
      assert.strictEqual(items[0].data.zarPerSqm, 28_500);
      assert.strictEqual(items[0].data.propertyCount, 312);
      assert.strictEqual(items[0].data.valueChangePct, 12.4);
      assert.strictEqual('geometry' in items[0].data, false, 'must strip raw geometry from CompareItem.data');
      assert.strictEqual(items[0].data.provenance?.sourceId, 'coct-valuations-suburbs-gv2025');
      assert.strictEqual(items[0].data.provenance?.verificationStatus, 'verified-source-record');
    } finally {
      await harness.cleanup();
    }
  });

  it('handles hyphenated suburb bo-kaap fallback lookup and stores clean displayAreaName in Compare', async () => {
    const fetchMock = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('search=bo+kaap') || url.includes('search=bo%20kaap')) {
        return makeJsonResponse({ suburbs: [], source: 'GV2025' });
      }
      if (url.includes('search=bo-kaap')) {
        return makeJsonResponse({
          suburbs: [
            {
              suburb: 'BO-KAAP',
              medianValueZar: 3_950_000,
              zarPerSqm: 22_100,
              propertyCount: 540,
              valueChangePct: 8.2,
              provenanceBadge: 'GV2025',
            },
          ],
          source: 'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)',
        });
      }
      return makeJsonResponse({}, 404);
    }) as typeof globalThis.fetch;

    const harness = await renderAreaDetailPage('/app/areas/bo-kaap', fetchMock);
    try {
      const compareBtn = (Array.from(harness.container.querySelectorAll('button')) as HTMLButtonElement[]).find(
        (btn) => btn.textContent?.trim() === 'Compare'
      );
      assert.ok(compareBtn, 'must render Compare button');

      await act(async () => {
        compareBtn!.click();
      });

      const items = harness.getCompareItems();
      assert.strictEqual(items.length, 1);
      assert.strictEqual(items[0].title, 'BO-KAAP');
      assert.strictEqual(items[0].data?.valuationZar, 3_950_000);
    } finally {
      await harness.cleanup();
    }
  });

  for (const scenario of [
    { label: 'HTTP 502', status: 502, body: { error: 'UPSTREAM_UNAVAILABLE', detail: 'Upstream unavailable.' } },
    { label: 'HTTP 504', status: 504, body: { error: 'UPSTREAM_TIMEOUT', detail: 'Upstream timed out.' } },
    { label: 'HTTP 429', status: 429, body: { error: 'Too many suburb dashboard requests, please try again later.' } },
    { label: 'network rejection', status: null, body: null },
  ]) {
    it(`shows accessible error banner with Retry button and suppresses Area not found on ${scenario.label}, then recovers on Retry`, async () => {
      let attempt = 0;
      const fetchMock = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/suburbs')) {
          attempt += 1;
          if (attempt === 1) {
            if (scenario.status === null) {
              throw new TypeError('Failed to fetch');
            }
            return makeJsonResponse(scenario.body, scenario.status);
          }
          return makeJsonResponse({
            suburbs: [
              {
                suburb: 'CAMPS BAY EXT 2',
                medianValueZar: 14_250_000,
                zarPerSqm: 28_500,
                propertyCount: 312,
                valueChangePct: 12.4,
                provenanceBadge: 'GV2025',
              },
            ],
            source: 'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)',
          });
        }
        return makeJsonResponse({}, 404);
      }) as typeof globalThis.fetch;

      const harness = await renderAreaDetailPage('/app/areas/camps-bay-ext-2', fetchMock);
      try {
        const alertEl = harness.container.querySelector('[role="alert"]');
        assert.ok(alertEl, `must render accessible role="alert" banner on ${scenario.label}`);
        assert.ok(
          !harness.container.textContent?.includes('Area not found'),
          `must not mask ${scenario.label} as Area not found`
        );
        assert.ok(
          !harness.container.textContent?.includes('DEMO — area detail shell'),
          'must not display outdated DEMO banner'
        );
        if (scenario.status !== null) {
          assert.ok(
            alertEl!.textContent?.includes(String(scenario.status)),
            `must surface HTTP ${scenario.status} status`
          );
        }

        const retryBtn = (Array.from(harness.container.querySelectorAll('button')) as HTMLButtonElement[]).find(
          (btn) => btn.textContent?.trim() === 'Retry'
        );
        assert.ok(retryBtn, 'must render Retry button');
        assert.ok(retryBtn!.className.includes('min-h-[44px]'), 'Retry button must preserve 44px touch target');

        await act(async () => {
          retryBtn!.click();
        });
        await flushMicrotasks();

        assert.strictEqual(attempt, 2, 'Retry must re-request /api/suburbs');
        assert.ok(
          harness.container.textContent?.includes('Live Suburb Valuation Roll — CAMPS BAY EXT 2'),
          'must hydrate suburb after Retry succeeds'
        );
      } finally {
        await harness.cleanup();
      }
    });
  }

  it('shows Area not found on HTTP 200 miss without DEMO banner and renders exactly five live-backed tabs', async () => {
    const fetchMock = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/suburbs')) {
        return makeJsonResponse({
          suburbs: [],
          source: 'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)',
        });
      }
      return makeJsonResponse({}, 404);
    }) as typeof globalThis.fetch;

    const harness = await renderAreaDetailPage('/app/areas/unknown-place', fetchMock);
    try {
      const text = harness.container.textContent ?? '';
      assert.ok(text.includes('Area not found'), 'must render Area not found when HTTP 200 returns no match');
      assert.ok(!text.includes('DEMO — area detail shell'), 'must not render outdated DEMO banner');
      assert.ok(!text.includes('Population & Density'), 'must not render static Population & Density row');

      const tabLabels = Array.from(harness.container.querySelectorAll('[role="tab"]')).map((el) =>
        el.textContent?.trim()
      );
      assert.deepStrictEqual(tabLabels, [
        'Overview',
        'Market Signals',
        'Environmental Analysis',
        'Projects & Activity',
        'Provenance',
      ]);
      assert.ok(!tabLabels.includes('Planning & Policy'), 'must remove Planning & Policy tab');
      assert.ok(!tabLabels.includes('Infrastructure & Services'), 'must remove Infrastructure & Services tab');
    } finally {
      await harness.cleanup();
    }
  });
});
