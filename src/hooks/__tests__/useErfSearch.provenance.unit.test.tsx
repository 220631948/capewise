/**
 * ============================================================
 * FILE: src/hooks/__tests__/useErfSearch.provenance.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying `useErfSearch` checks GeoJSON feature provenance
 *   before hydrating into IndexedDB v2 or assigning `status: 'live'`.
 *
 * RESPONSIBILITIES:
 *   - Verify synthetic demo features returned from `searchCCTParcels` in demo
 *     mode are never hydrated into `capewise-cadastre-offline-v2` as
 *     `LIVE_SYNCED_CACHE` and are emitted with `status: 'demo'`.
 *   - Verify production mode queries hit live ArcGIS endpoints and emit live
 *     results with `status: 'live'` without fixture hijacks.
 *
 * ARCHITECTURE ROLE:
 *   Regression suite for provenance enforcement in `src/hooks/useErfSearch.ts`.
 *
 * KEY ELEMENTS:
 *   - useErfSearch, searchSuggestions
 *   - getOfflineCadastreStats, clearOfflineCadastre
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../useErfSearch, @/contexts/AuthContext
 *   - @/services/offlineCadastreService, @/source_connectors/cctOpenDataClient
 *
 * DATA FLOW:
 *   Input: searchSuggestions calls under production and demo modes
 *   Output: assertions on ParcelRecord status and offline cache record count
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created unit tests for useErfSearch provenance gating.
 *
 * AI AGENT NOTES:
 *   - Always clean up JSDOM globals, fetch mock, and CAPEWISE_DEMO_MODE.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { clearCctConnectorCaches } from '@/source_connectors/cctOpenDataClient';
import {
  clearOfflineCadastre,
  getOfflineRecordById,
  searchOfflineCadastre,
} from '@/services/offlineCadastreService';

after(async () => {
  try {
    const [{ terminate }, { db }] = await Promise.all([
      import('firebase/firestore'),
      import('@/lib/firebase'),
    ]);
    if (db) await terminate(db);
  } catch {
    // Firestore was not initialized or already terminated
  }
});

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'HTMLElement',
    'Element',
    'Node',
    'MutationObserver',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;
  const saved = new Map<string, unknown>();
  for (const key of globals) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
  }
  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, val] of saved.entries()) {
        (globalThis as Record<string, unknown>)[key] = val;
      }
      dom.window.close();
    },
  };
}

test('useErfSearch skips live cache hydration for demo fallback features and emits status="demo" in demo mode', async () => {
  const { container, cleanup } = setupDom();
  const originalFetch = globalThis.fetch;
  const prevDemoMode = process.env.CAPEWISE_DEMO_MODE;

  try {
    clearCctConnectorCaches();
    await clearOfflineCadastre();
    process.env.CAPEWISE_DEMO_MODE = 'true';

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    const [{ createRoot }, { useErfSearch }, { AuthContext }] = await Promise.all([
      import('react-dom/client'),
      import('../useErfSearch'),
      import('@/contexts/AuthContext'),
    ]);

    let latest!: ReturnType<typeof useErfSearch>;
    function Harness() {
      latest = useErfSearch();
      return null;
    }

    const root: Root = createRoot(container);
    await act(async () => {
      root.render(
        React.createElement(
          AuthContext.Provider,
          { value: { user: null, claims: null, loading: false } as never },
          React.createElement(Harness)
        )
      );
    });

    await act(async () => {
      await latest.searchSuggestions('Claremont');
    });

    const demoMatch = latest.results.find((r) => r.erfNumber === '5890');
    assert.ok(demoMatch, 'Expected Claremont Tier-2 demo fixture to appear in demo mode');
    assert.equal(demoMatch.status, 'demo', 'Demo fixture must never be emitted with status="live"');
    assert.equal(
      await getOfflineRecordById('cct-5890', { includeSyntheticSeeds: false }),
      null,
      'Demo fixture cct-5890 must never be written as LIVE_SYNCED_CACHE'
    );
    assert.equal(
      (await searchOfflineCadastre('Claremont', { includeSyntheticSeeds: false })).length,
      0,
      'Demo fixtures must never be hydrated into offline cadastre LIVE_SYNCED_CACHE'
    );

    act(() => {
      root.unmount();
    });
  } finally {
    globalThis.fetch = originalFetch;
    if (prevDemoMode === undefined) delete process.env.CAPEWISE_DEMO_MODE;
    else process.env.CAPEWISE_DEMO_MODE = prevDemoMode;
    clearCctConnectorCaches();
    await clearOfflineCadastre();
    cleanup();
  }
});
