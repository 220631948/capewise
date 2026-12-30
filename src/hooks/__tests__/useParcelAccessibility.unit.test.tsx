/**
 * ============================================================
 * FILE: src/hooks/__tests__/useParcelAccessibility.unit.test.tsx
 * PURPOSE:
 *   Unit tests for the shared useParcelAccessibility client hook verifying
 *   cross-surface in-flight request deduplication, abort on unmount,
 *   non-caching of unavailable/timeout/error states, and synchronized retry()
 *   recovery across map overlay and property drawer subscribers.
 *
 * RESPONSIBILITIES:
 *   - Verify two simultaneous subscribers for the same parcel issue one POST
 *   - Verify aborting the fetch when the last subscriber unmounts
 *   - Verify unavailable/timeout/HTTP errors are never cached
 *   - Verify retry() issues a fresh network call and updates all subscribers
 *
 * ARCHITECTURE ROLE:
 *   Client hook unit test suite auto-discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 createRoot + act harness
 *   - Dual-subscriber deduplication and retry synchronization tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../useParcelAccessibility
 *
 * DATA FLOW:
 *   Input: mocked fetchImpl and getIdToken injected into useParcelAccessibility.
 *   Output: assertions on fetch counts, abort signals, and rendered subscriber states.
 *
 * CHANGE NOTES:
 *   - Created 2026-12-30 for shared client accessibility hook verification.
 * ============================================================
 */

import { describe, test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  useParcelAccessibility,
  resetParcelAccessibilityCacheForTest,
  type UseParcelAccessibilityResult
} from '../useParcelAccessibility.ts';
import type { AccessibilityScorecard } from '../../types/accessibilityScorecard.ts';

const ORIGIN: [number, number] = [18.4241, -33.9249];

const AVAILABLE_SCORECARD: AccessibilityScorecard = {
  parcelSg26: 'C01600000000102900000',
  status: 'available',
  walkScore15Min: 80,
  transitScore15Min: 60,
  amenitiesWithin15MinWalk: {
    schools: 2,
    healthcare: 1,
    groceryRetail: 3,
    publicParks: 1,
    mycitiBusStops: 2,
    railStations: 1
  },
  isochroneContours: {
    minutes5: {
      type: 'Feature',
      properties: { minutes: 5 },
      geometry: {
        type: 'Polygon',
        coordinates: [[[18.42, -33.93], [18.43, -33.93], [18.43, -33.92], [18.42, -33.92], [18.42, -33.93]]]
      }
    },
    minutes10: {
      type: 'Feature',
      properties: { minutes: 10 },
      geometry: {
        type: 'Polygon',
        coordinates: [[[18.41, -33.94], [18.44, -33.94], [18.44, -33.91], [18.41, -33.91], [18.41, -33.94]]]
      }
    },
    minutes15: {
      type: 'Feature',
      properties: { minutes: 15 },
      geometry: {
        type: 'Polygon',
        coordinates: [[[18.4, -33.95], [18.45, -33.95], [18.45, -33.9], [18.4, -33.9], [18.4, -33.95]]]
      }
    },
    networkVersion: 'OSM_WESTERN_CAPE_2026_Q4'
  },
  provenance: {
    networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
    evidenceTier: 'Tier 0'
  }
};

const TIMEOUT_SCORECARD: AccessibilityScorecard = {
  parcelSg26: 'C01600000000102900000',
  status: 'timeout',
  walkScore15Min: null,
  transitScore15Min: null,
  amenitiesWithin15MinWalk: {
    schools: 0,
    healthcare: 0,
    groceryRetail: 0,
    publicParks: 0,
    mycitiBusStops: 0,
    railStations: 0
  },
  isochroneContours: null,
  provenance: {
    networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
    evidenceTier: 'unavailable'
  },
  unavailableReason: 'Network routing exceeded the 250ms bound.'
};

async function withDom(
  fn: (ctx: {
    render: (el: React.ReactElement) => Promise<void>;
    unmount: () => Promise<void>;
    flush: () => Promise<void>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map'
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const flush = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  };

  try {
    await fn({
      render: async (el) => {
        await act(async () => {
          root.render(el);
        });
        await flush();
      },
      unmount: async () => {
        await act(async () => {
          root.unmount();
        });
      },
      flush
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

afterEach(() => {
  resetParcelAccessibilityCacheForTest();
});

describe('useParcelAccessibility', () => {
  test('deduplicates concurrent in-flight requests across map overlay and property drawer subscribers', async () => {
    let fetchCount = 0;
    let resolveFetch!: () => void;
    const gate = new Promise<void>((resolve) => {
      resolveFetch = resolve;
    });

    const mockFetch = (async () => {
      fetchCount += 1;
      await gate;
      return {
        ok: true,
        status: 200,
        json: async () => AVAILABLE_SCORECARD
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const getIdToken = async () => 'token-123';
    const states: Record<string, UseParcelAccessibilityResult> = {};

    function Subscriber({ name }: { name: string }) {
      states[name] = useParcelAccessibility({
        parcelSg26: 'C01600000000102900000',
        origin: ORIGIN,
        enabled: true,
        fetchImpl: mockFetch,
        getIdToken
      });
      return null;
    }

    await withDom(async ({ render, flush }) => {
      await render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(Subscriber, { name: 'mapOverlay' }),
          React.createElement(Subscriber, { name: 'propertyDrawer' })
        )
      );

      assert.equal(fetchCount, 1, 'Two mounted subscribers must issue only one POST request');
      assert.equal(states.mapOverlay.isLoading, true);
      assert.equal(states.propertyDrawer.isLoading, true);

      resolveFetch();
      await flush();

      assert.equal(states.mapOverlay.isLoading, false);
      assert.equal(states.propertyDrawer.isLoading, false);
      assert.equal(states.mapOverlay.scorecard?.walkScore15Min, 80);
      assert.equal(states.propertyDrawer.scorecard?.walkScore15Min, 80);
      assert.equal(states.mapOverlay.error, null);
      assert.equal(states.propertyDrawer.error, null);
    });
  });

  test('aborts in-flight fetch when the last subscriber unmounts', async () => {
    let capturedSignal: AbortSignal | null = null;

    const mockFetch = (async (_url: string, init?: RequestInit) => {
      capturedSignal = init?.signal ?? null;
      return new Promise<Response>(() => {
        // Never resolves; expects abort on unmount
      });
    }) as unknown as typeof fetch;

    function Subscriber() {
      useParcelAccessibility({
        parcelSg26: 'SG26-ABORT',
        origin: ORIGIN,
        enabled: true,
        fetchImpl: mockFetch,
        getIdToken: async () => null
      });
      return null;
    }

    await withDom(async ({ render, unmount }) => {
      await render(React.createElement(Subscriber));
      assert.ok(capturedSignal, 'AbortSignal must be passed to fetch');
      assert.equal(capturedSignal.aborted, false);

      await unmount();
      assert.equal(capturedSignal.aborted, true, 'In-flight fetch must abort when last subscriber unmounts');
    });
  });

  test('does not cache timeout responses and retry() updates all subscribed components on recovery', async () => {
    let callCount = 0;
    const mockFetch = (async () => {
      callCount += 1;
      if (callCount === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => TIMEOUT_SCORECARD
        } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => AVAILABLE_SCORECARD
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const getIdToken = async () => 'token-retry';
    const states: Record<string, UseParcelAccessibilityResult> = {};

    function Subscriber({ name }: { name: string }) {
      states[name] = useParcelAccessibility({
        parcelSg26: 'C01600000000102900000',
        origin: ORIGIN,
        enabled: true,
        fetchImpl: mockFetch,
        getIdToken
      });
      return null;
    }

    await withDom(async ({ render, flush }) => {
      await render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(Subscriber, { name: 'mapOverlay' }),
          React.createElement(Subscriber, { name: 'propertyDrawer' })
        )
      );

      assert.equal(callCount, 1);
      assert.match(states.mapOverlay.error ?? '', /250ms/);
      assert.match(states.propertyDrawer.error ?? '', /250ms/);

      // Trigger retry from mapOverlay and verify BOTH mapOverlay and propertyDrawer recover
      await act(async () => {
        states.mapOverlay.retry();
      });
      await flush();

      assert.equal(callCount, 2, 'retry() must issue a fresh network request');
      assert.equal(states.mapOverlay.error, null, 'mapOverlay error must clear on retry success');
      assert.equal(states.propertyDrawer.error, null, 'propertyDrawer error must clear on retry success');
      assert.equal(states.mapOverlay.scorecard?.walkScore15Min, 80);
      assert.equal(states.propertyDrawer.scorecard?.walkScore15Min, 80);
    });
  });
});
