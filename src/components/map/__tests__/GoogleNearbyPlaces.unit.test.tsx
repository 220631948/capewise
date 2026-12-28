/**
 * ============================================================
 * FILE: src/components/map/__tests__/GoogleNearbyPlaces.unit.test.tsx
 * PURPOSE:
 *   Unit tests for GoogleNearbyPlaces verifying fail-loud HTTP 503 outage
 *   rendering and unified category classification so "Other" never leaks
 *   matched categories.
 *
 * RESPONSIBILITIES:
 *   - Verify HTTP 503 response renders an unavailable alert banner instead of
 *     "No POIs Found"
 *   - Verify classifyNearbyPlaceCategory maps transit, school, health, retail,
 *     food, and other consistently
 *   - Verify clicking the "Other" filter pill excludes matched primaryTypes
 *     (restaurant, cafe, hospital, pharmacy, bus_stop, school, store)
 *
 * ARCHITECTURE ROLE:
 *   Component regression suite discovered by `npm run test:all`.
 *
 * KEY ELEMENTS:
 *   - GoogleNearbyPlaces, classifyNearbyPlaceCategory
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/map/GoogleNearbyPlaces
 *
 * DATA FLOW:
 *   Input: Mocked fetch responses from /api/maps/placesNearby
 *   Output: DOM assertions on alert banner and filtered place cards
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for HTTP 503 unavailable state and "Other" filter parity.
 *
 * AI AGENT NOTES:
 *   - Always restore globalThis.fetch and clean up JSDOM after each test.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import {
  GoogleNearbyPlaces,
  classifyNearbyPlaceCategory,
} from '@/components/map/GoogleNearbyPlaces';

const ORIGINAL_FETCH = globalThis.fetch;

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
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

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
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

let activeRoot: Root | null = null;
let activeEnv: DomEnv | null = null;

afterEach(async () => {
  if (activeRoot) {
    await act(async () => {
      activeRoot?.unmount();
    });
    activeRoot = null;
  }
  activeEnv?.cleanup();
  activeEnv = null;
  globalThis.fetch = ORIGINAL_FETCH;
});

describe('GoogleNearbyPlaces — HTTP 503 outage handling and category filtering', () => {
  it('classifies primaryType values consistently across all groups', () => {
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

  it('renders an unavailable alert banner on HTTP 503 instead of "No POIs Found"', async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          error: 'Google Maps Platform key not configured on server.',
          status: 'unavailable',
          places: [],
        }),
        {
          status: 503,
          headers: { 'content-type': 'application/json' },
        }
      )) as typeof fetch;

    activeEnv = setupDom();
    activeRoot = createRoot(activeEnv.container);

    await act(async () => {
      activeRoot!.render(
        React.createElement(GoogleNearbyPlaces, {
          location: { lat: -33.9249, lng: 18.4241 },
        })
      );
    });

    // Flush microtasks for async fetch + state updates
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const text = activeEnv.container.textContent || '';
    const alertEl = activeEnv.container.querySelector('[role="alert"]');
    assert.ok(alertEl, 'Should render an alert element on HTTP 503');
    assert.ok(
      text.includes('Nearby Places Unavailable'),
      `Expected unavailable heading, got: ${text}`
    );
    assert.ok(
      !text.includes('No POIs Found'),
      'Must not render "No POIs Found" during an HTTP 503 outage'
    );
  });

  it('filters "Other" strictly without leaking matched categories like restaurant, pharmacy, or bus_stop', async () => {
    const samplePlaces = [
      {
        id: 'p1',
        displayName: { text: 'Test Cafe' },
        formattedAddress: '1 Loop St',
        primaryType: 'cafe',
      },
      {
        id: 'p2',
        displayName: { text: 'City Pharmacy' },
        formattedAddress: '2 Long St',
        primaryType: 'pharmacy',
      },
      {
        id: 'p3',
        displayName: { text: 'MyCiTi Civic Stop' },
        formattedAddress: '3 Hertzog Blvd',
        primaryType: 'bus_stop',
      },
      {
        id: 'p4',
        displayName: { text: 'District Six Museum' },
        formattedAddress: '25A Buitenkant St',
        primaryType: 'museum',
      },
    ];

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ places: samplePlaces }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    activeEnv = setupDom();
    activeRoot = createRoot(activeEnv.container);

    await act(async () => {
      activeRoot!.render(
        React.createElement(GoogleNearbyPlaces, {
          location: { lat: -33.9249, lng: 18.4241 },
        })
      );
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });

    const buttons = Array.from(activeEnv.container.querySelectorAll('button'));
    const otherBtn = buttons.find((b) => (b.textContent || '').includes('Other (1)'));
    assert.ok(otherBtn, 'Expected "Other (1)" category pill button');

    await act(async () => {
      otherBtn.click();
    });

    const filteredText = activeEnv.container.textContent || '';
    assert.ok(filteredText.includes('District Six Museum'), 'Other filter should show museum');
    assert.ok(!filteredText.includes('Test Cafe'), 'Other filter must exclude cafe');
    assert.ok(!filteredText.includes('City Pharmacy'), 'Other filter must exclude pharmacy');
    assert.ok(!filteredText.includes('MyCiTi Civic Stop'), 'Other filter must exclude bus_stop');
  });
});
