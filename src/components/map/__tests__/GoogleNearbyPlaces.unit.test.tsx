/**
 * ============================================================
 * FILE: src/components/map/__tests__/GoogleNearbyPlaces.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying GoogleNearbyPlaces aligns with the shared OSINT
 *   reliability envelope on HTTP 503 outages (never rendering "No POIs Found"
 *   on service unavailability), supports Retry recovery, renders "No POIs Found"
 *   on genuine HTTP 200 empty responses, and filters "Other" consistently with
 *   the shared POI taxonomy mapper.
 *
 * RESPONSIBILITIES:
 *   - Assert HTTP 503 renders an accessible outage alert banner and Retry button
 *   - Assert Retry re-fetches and recovers when upstream becomes available
 *   - Assert HTTP 200 empty list renders "No POIs Found"
 *   - Assert classifyNearbyPlaceCategory maps all category groups consistently
 *   - Assert clicking "Other" filter displays only non-named-category POIs matching pill count
 *
 * ARCHITECTURE ROLE:
 *   Deterministic JSDOM component unit test executed via node:test + tsx.
 *
 * KEY ELEMENTS:
 *   - GoogleNearbyPlaces, classifyNearbyPlaceCategory
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:assert/strict, node:test
 *   - ../GoogleNearbyPlaces
 *
 * DATA FLOW:
 *   Input:  Mocked POST /api/maps/placesNearby HTTP responses (503, 200 empty, 200 mixed)
 *   Output: Verified DOM outage banner, empty state, and category filtering
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created and unified for OSINT reliability envelope and shared POI taxonomy verification.
 * ============================================================
 */

import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GoogleNearbyPlaces,
  classifyNearbyPlaceCategory,
} from '../GoogleNearbyPlaces';

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 15));
  });
}

function setupDom(): {
  container: HTMLElement;
  root: Root;
  cleanup: () => void;
} {
  const dom = new JSDOM("<!doctype html><html><body><div id='root'></div></body></html>", {
    url: 'http://localhost:5173/',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  return {
    container,
    root,
    cleanup: () => {
      act(() => {
        root.unmount();
      });
      g.window = prev.window;
      g.document = prev.document;
      g.HTMLElement = prev.HTMLElement;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

test('classifyNearbyPlaceCategory maps primaryType values consistently across all groups', () => {
  assert.strictEqual(classifyNearbyPlaceCategory('bus_stop'), 'transit');
  assert.strictEqual(classifyNearbyPlaceCategory('transit_station'), 'transit');
  assert.strictEqual(classifyNearbyPlaceCategory('primary_school'), 'school');
  assert.strictEqual(classifyNearbyPlaceCategory('hospital'), 'health');
  assert.strictEqual(classifyNearbyPlaceCategory('pharmacy'), 'health');
  assert.strictEqual(classifyNearbyPlaceCategory('grocery_store'), 'retail');
  assert.strictEqual(classifyNearbyPlaceCategory('restaurant'), 'food');
  assert.strictEqual(classifyNearbyPlaceCategory('cafe'), 'food');
  assert.strictEqual(classifyNearbyPlaceCategory('museum'), 'other');
  assert.strictEqual(classifyNearbyPlaceCategory('park'), 'other');
});

test('GoogleNearbyPlaces renders outage banner on HTTP 503 instead of No POIs Found and recovers on Retry', async () => {
  const prevFetch = globalThis.fetch;
  let calls = 0;

  globalThis.fetch = (async () => {
    calls += 1;
    if (calls === 1) {
      return new Response(
        JSON.stringify({
          places: [],
          status: 'unavailable',
          error: 'Nearby places service is temporarily unavailable.',
          reliability: {
            status: 'unavailable',
            measurementState: 'unavailable',
            data: null,
            provenance: {
              providerId: 'google-places-nearby',
              source: 'Google Places Nearby',
              attribution: 'Google Maps Platform',
              retrievedAt: '2026-12-28T00:00:00Z',
              lifecycleState: 'UNAVAILABLE',
            },
            error: {
              code: 'OSINT_UPSTREAM_HTTP_ERROR',
              message: 'Nearby places service is temporarily unavailable.',
              statusCode: 503,
              retryable: true,
            },
          },
        }),
        { status: 503, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({
        status: 'ok',
        places: [
          {
            id: 'place-1',
            displayName: { text: 'Civic Centre Bus Station' },
            formattedAddress: '12 Hertzog Blvd, Cape Town',
            primaryType: 'bus_station',
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  const { container, root, cleanup } = setupDom();

  try {
    act(() => {
      root.render(<GoogleNearbyPlaces location={{ lat: -33.9249, lng: 18.4241 }} />);
    });
    await flushMicrotasks();

    const alertEl = container.querySelector('[role="alert"]');
    assert.ok(alertEl, "Expected an accessible role='alert' outage banner on HTTP 503");
    assert.ok(
      container.textContent?.includes('Nearby Places Unavailable'),
      'Expected outage heading on HTTP 503'
    );
    assert.equal(
      container.textContent?.includes('No POIs Found'),
      false,
      "Must never display 'No POIs Found' when backend returns HTTP 503"
    );

    const retryBtn = (
      Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
    ).find((b) => b.textContent?.includes('Retry'));
    assert.ok(retryBtn, 'Expected Retry button in outage banner');

    act(() => {
      retryBtn.click();
    });
    await flushMicrotasks();

    assert.equal(calls, 2);
    assert.ok(
      container.textContent?.includes('Civic Centre Bus Station'),
      'Expected recovered place after Retry'
    );
  } finally {
    cleanup();
    globalThis.fetch = prevFetch;
  }
});

test('GoogleNearbyPlaces renders No POIs Found on HTTP 200 empty response', async () => {
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        status: 'empty',
        places: [],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;

  const { container, root, cleanup } = setupDom();

  try {
    act(() => {
      root.render(<GoogleNearbyPlaces location={{ lat: -33.9249, lng: 18.4241 }} />);
    });
    await flushMicrotasks();

    assert.ok(
      container.textContent?.includes('No POIs Found'),
      "Expected 'No POIs Found' on genuine HTTP 200 empty response"
    );
    assert.equal(container.querySelector('[role="alert"]'), null);
  } finally {
    cleanup();
    globalThis.fetch = prevFetch;
  }
});

test('GoogleNearbyPlaces Other filter accurately matches shared POI taxonomy count without leaking named categories', async () => {
  const prevFetch = globalThis.fetch;

  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        status: 'ok',
        places: [
          {
            id: 'p-transit',
            displayName: { text: 'MyCiTi Station' },
            formattedAddress: '3 Hertzog Blvd',
            primaryType: 'bus_station',
          },
          {
            id: 'p-food',
            displayName: { text: 'Kloof Cafe' },
            formattedAddress: '1 Loop St',
            primaryType: 'coffee_shop',
          },
          {
            id: 'p-health',
            displayName: { text: 'City Pharmacy' },
            formattedAddress: '2 Long St',
            primaryType: 'pharmacy',
          },
          {
            id: 'p-other-1',
            displayName: { text: "Company's Garden" },
            formattedAddress: 'Queen Victoria St',
            primaryType: 'national_park',
          },
          {
            id: 'p-other-2',
            displayName: { text: 'District Six Museum' },
            formattedAddress: '25A Buitenkant St',
            primaryType: 'museum',
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;

  const { container, root, cleanup } = setupDom();

  try {
    act(() => {
      root.render(<GoogleNearbyPlaces location={{ lat: -33.9249, lng: 18.4241 }} />);
    });
    await flushMicrotasks();

    const otherBtn = (
      Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
    ).find((b) => b.textContent?.includes('Other') && b.textContent?.includes('(2)'));
    assert.ok(otherBtn, "Expected 'Other (2)' filter pill");

    act(() => {
      otherBtn.click();
    });

    const text = container.textContent ?? '';
    assert.ok(text.includes("Company's Garden"));
    assert.ok(text.includes('District Six Museum'));
    assert.equal(text.includes('MyCiTi Station'), false);
    assert.equal(text.includes('Kloof Cafe'), false);
    assert.equal(text.includes('City Pharmacy'), false);
  } finally {
    cleanup();
    globalThis.fetch = prevFetch;
  }
});
