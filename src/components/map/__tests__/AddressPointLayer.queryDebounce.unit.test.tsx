/**
 * ============================================================
 * FILE: src/components/map/__tests__/AddressPointLayer.queryDebounce.unit.test.tsx
 * PURPOSE:
 *   Regression gate for the /api/proxy 429 storm: MapPage re-renders every
 *   frame with a fresh `center` array literal, so AddressPointLayer must
 *   debounce viewport queries (QUERY_DEBOUNCE_MS = 500) and abort the
 *   superseded in-flight query instead of issuing one proxy request per frame.
 *
 * RESPONSIBILITIES:
 *   - Assert no query reaches /api/proxy inside the 500ms debounce window.
 *   - Assert exactly one debounced query fires, carrying an abort signal.
 *   - Assert a viewport change aborts the previous signal and issues one new
 *     query for the new center.
 *   - Assert unmount aborts the outstanding signal.
 *
 * HARNESS: jsdom + createRoot + act, mirrored from
 *   AddressPointLayer.hooksOrder.unit.test.tsx. globalThis.fetch is stubbed to
 *   record every proxy URL + AbortSignal and resolve an empty GeoJSON
 *   FeatureCollection, so the component returns null and never renders
 *   <Source> (which needs a real MapLibre context).
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import AddressPointLayer from '../AddressPointLayer';

// AddressPointLayer.tsx QUERY_DEBOUNCE_MS (module-private, not exported).
const QUERY_DEBOUNCE_MS = 500;
// Slack under the debounce: fetch timestamps are compared against it, never a
// sleep duration, so a slow CI box cannot make the test flaky.
const EARLY_SLACK_MS = 50;

const CENTER_A: [number, number] = [18.4241, -33.9249];
const CENTER_B: [number, number] = [18.5, -33.8];

const EMPTY_GEOJSON = { type: 'FeatureCollection', features: [] };

interface RecordedCall {
  url: string;
  signal: AbortSignal | undefined;
  at: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface DomHarness {
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    fetch: g.fetch,
    getComputedStyle: g.getComputedStyle,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const h: DomHarness = {
    container,
    mount: async (element) => {
      await act(async () => {
        root.render(element);
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };

  try {
    await fn(h);
  } finally {
    await h.unmount().catch(() => {});
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.fetch = prev.fetch;
    g.getComputedStyle = prev.getComputedStyle;
    dom.window.close();
  }
}

describe('AddressPointLayer viewport query debounce + abort', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('debounces viewport queries to one proxy call and aborts the superseded query', async () => {
    const calls: RecordedCall[] = [];
    (globalThis as Record<string, unknown>).fetch = async (input: unknown, init?: RequestInit) => {
      calls.push({ url: String(input), signal: init?.signal ?? undefined, at: performance.now() });
      return new Response(JSON.stringify(EMPTY_GEOJSON), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    await withDom(async ({ mount }) => {
      const mountedAt = performance.now();
      await mount(
        React.createElement(AddressPointLayer, { visible: true, center: CENTER_A, radiusM: 2000 })
      );

      // Nothing may reach /api/proxy inside the debounce window.
      await act(async () => {
        await sleep(QUERY_DEBOUNCE_MS - 80);
      });
      const insideWindow = calls.filter(
        (c) => c.at - mountedAt < QUERY_DEBOUNCE_MS - EARLY_SLACK_MS
      );
      assert.equal(insideWindow.length, 0, 'query fired inside the 500ms debounce window');

      // Cross the debounce: exactly one query for the first viewport.
      await act(async () => {
        await sleep(250);
      });
      assert.equal(calls.length, 1, 'expected exactly one debounced query');
      const first = calls[0];
      assert.match(first.url, /\/api\/proxy\?url=/);
      assert.ok(
        first.at - mountedAt >= QUERY_DEBOUNCE_MS - EARLY_SLACK_MS,
        'first query must be debounced'
      );
      assert.ok(first.signal, 'query must pass an AbortSignal');
      assert.equal(first.signal.aborted, false);

      // Viewport moves: the effect cleanup must abort the superseded query.
      const rerenderedAt = performance.now();
      await mount(
        React.createElement(AddressPointLayer, { visible: true, center: CENTER_B, radiusM: 2000 })
      );
      assert.equal(
        first.signal.aborted,
        true,
        'superseded query must be aborted on viewport change'
      );

      await act(async () => {
        await sleep(QUERY_DEBOUNCE_MS + 200);
      });
      assert.equal(calls.length, 2, 'second viewport must issue exactly one new query');
      const second = calls[1];
      assert.notEqual(second.url, first.url, 'new center must produce a different upstream query');
      assert.ok(
        second.at - rerenderedAt >= QUERY_DEBOUNCE_MS - EARLY_SLACK_MS,
        'second query must be debounced'
      );
      assert.equal(second.signal?.aborted, false, 'live query must not be aborted');
    });

    // withDom unmounted the root in its finally block.
    assert.equal(calls.length, 2);
    assert.equal(calls[1].signal?.aborted, true, 'unmount must abort the outstanding query');
  });
});
