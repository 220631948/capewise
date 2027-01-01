/**
 * ============================================================
 * FILE: src/hooks/__tests__/useCommercialErfLookup.unit.test.tsx
 * PURPOSE:
 *   Unit tests for useCommercialErfLookup covering stale-request cancellation,
 *   ambiguous suburb selection, loading state resets, and isCurrentRequest
 *   coordination.
 *
 * RESPONSIBILITIES:
 *   - Verify out-of-order lookup responses are discarded and do not clobber
 *     the latest parcel or prematurely clear isLookingUpErf
 *   - Verify 409 ambiguous suburb responses populate ambiguousSuburbs and
 *     re-querying with a selected suburb resolves the parcel
 *   - Verify loading state resets cleanly on 200, 404, 503, and network errors
 *   - Verify onLookupStart, onResolved, and isCurrentRequest(requestId) stay
 *     synchronized across overlapping requests
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/hooks/useCommercialErfLookup.ts.
 *
 * KEY ELEMENTS:
 *   - JSDOM React 19 harness for useCommercialErfLookup
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:test, node:assert/strict
 *   - ../useCommercialErfLookup
 *
 * DATA FLOW:
 *   Input: deferred/status-mocked globalThis.fetch responses and hook inputs
 *   Output: assertions on hook state, callbacks, and isCurrentRequest()
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added tests for optional ambiguousWithSuburbs and
 *     function-based serviceUnavailable message builders.
 *   - 2026-12-30: Created unit tests for useCommercialErfLookup.
 * ============================================================
 */

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  useCommercialErfLookup,
  type CommercialErfLookupMessages,
  type NormalizedCommercialErfParcel,
  type UseCommercialErfLookupResult,
} from '../useCommercialErfLookup';

const TEST_MESSAGES: CommercialErfLookupMessages = {
  missingErf: 'Enter an Erf number.',
  fetchUnavailable: 'Fetch unavailable.',
  ambiguousFallback: 'Multiple suburbs matched.',
  notFound: (erf, suburb) => (suburb ? `Not found: ${erf} in ${suburb}` : `Not found: ${erf}`),
  serviceUnavailable: 'Service unavailable.',
  networkError: 'Network error.',
};

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevFetch = globalThis.fetch;
  (globalThis as unknown as { window: unknown }).window = dom.window;
  (globalThis as unknown as { document: unknown }).document = dom.window.document;
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      (globalThis as unknown as { window: unknown }).window = prevWindow;
      (globalThis as unknown as { document: unknown }).document = prevDocument;
      globalThis.fetch = prevFetch;
      dom.window.close();
    },
  };
}

describe('useCommercialErfLookup', () => {
  it('cancels stale responses and keeps isCurrentRequest synchronized across overlapping lookups', async () => {
    const { container, cleanup } = setupDom();
    const root = createRoot(container);

    const deferredResolvers: Array<(res: Response) => void> = [];
    globalThis.fetch = (() =>
      new Promise<Response>((resolve) => {
        deferredResolvers.push(resolve);
      })) as typeof fetch;

    const startedIds: number[] = [];
    const resolvedEvents: Array<{ parcel: NormalizedCommercialErfParcel; requestId: number }> = [];
    let latest!: UseCommercialErfLookupResult;

    function Harness({ erfInput, suburbInput }: { erfInput: string; suburbInput: string }) {
      latest = useCommercialErfLookup({
        erfInput,
        suburbInput,
        messages: TEST_MESSAGES,
        onLookupStart: (requestId) => startedIds.push(requestId),
        onResolved: (parcel, requestId) => resolvedEvents.push({ parcel, requestId }),
      });
      return React.createElement('div', null, latest.resolvedParcel?.erfNumber ?? 'none');
    }

    try {
      await act(async () => {
        root.render(React.createElement(Harness, { erfInput: '100', suburbInput: '' }));
      });

      let firstPromise!: Promise<void>;
      let secondPromise!: Promise<void>;

      // Kick off request #1 (Erf 100)
      await act(async () => {
        firstPromise = latest.handleErfLookup('100', '');
      });
      assert.strictEqual(latest.isLookingUpErf, true);
      assert.deepStrictEqual(startedIds, [1]);
      assert.strictEqual(latest.isCurrentRequest(1), true);

      // Kick off request #2 (Erf 200) before request #1 settles
      await act(async () => {
        secondPromise = latest.handleErfLookup('200', 'SEA POINT');
      });
      assert.strictEqual(latest.isLookingUpErf, true);
      assert.deepStrictEqual(startedIds, [1, 2]);
      assert.strictEqual(latest.isCurrentRequest(1), false);
      assert.strictEqual(latest.isCurrentRequest(2), true);

      // Stale request #1 resolves first — must be ignored and must NOT clear isLookingUpErf
      await act(async () => {
        deferredResolvers[0](
          new Response(
            JSON.stringify({ erfNumber: '100', suburb: 'GARDENS', zoning: 'SR1' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
        await firstPromise;
      });
      assert.strictEqual(latest.isLookingUpErf, true);
      assert.strictEqual(latest.resolvedParcel, null);
      assert.strictEqual(resolvedEvents.length, 0);

      // Current request #2 resolves — must update parcel and clear isLookingUpErf
      await act(async () => {
        deferredResolvers[1](
          new Response(
            JSON.stringify({ erfNumber: '200', suburb: 'SEA POINT', zoning: 'GR2', extentM2: 500 }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
        await secondPromise;
      });
      assert.strictEqual(latest.isLookingUpErf, false);
      assert.strictEqual(latest.resolvedParcel?.erfNumber, '200');
      assert.strictEqual(latest.resolvedParcel?.suburb, 'SEA POINT');
      assert.strictEqual(resolvedEvents.length, 1);
      assert.strictEqual(resolvedEvents[0].requestId, 2);
      assert.strictEqual(latest.isCurrentRequest(2), true);
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });

  it('handles 409 ambiguous suburbs, suburb selection retry, and loading resets on 404/503/network errors', async () => {
    const { container, cleanup } = setupDom();
    const root = createRoot(container);

    let mode: '409' | '200' | '404' | '503' | 'network' = '409';
    globalThis.fetch = (async () => {
      if (mode === '409') {
        return new Response(JSON.stringify({ suburbs: ['SEA POINT', 'CAMPS BAY', ''] }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (mode === '200') {
        return new Response(
          JSON.stringify({ erfNumber: '1234', suburb: 'SEA POINT', zoning: 'GR4', extentM2: 810 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (mode === '404') {
        return new Response(JSON.stringify({ code: 'ERF_NOT_FOUND' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (mode === '503') {
        return new Response(JSON.stringify({ error: 'Down' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw new Error('offline');
    }) as typeof fetch;

    let latest!: UseCommercialErfLookupResult;

    function Harness({ erfInput, suburbInput }: { erfInput: string; suburbInput: string }) {
      latest = useCommercialErfLookup({
        erfInput,
        suburbInput,
        messages: TEST_MESSAGES,
      });
      return React.createElement('div', null, latest.erfLookupError ?? 'ok');
    }

    try {
      await act(async () => {
        root.render(React.createElement(Harness, { erfInput: '1234', suburbInput: '' }));
      });

      // Empty erf validation
      await act(async () => {
        await latest.handleErfLookup('   ', '');
      });
      assert.strictEqual(latest.erfLookupError, 'Enter an Erf number.');
      assert.strictEqual(latest.isLookingUpErf, false);

      // 409 populates filtered ambiguousSuburbs
      await act(async () => {
        await latest.handleErfLookup();
      });
      assert.deepStrictEqual(latest.ambiguousSuburbs, ['SEA POINT', 'CAMPS BAY']);
      assert.strictEqual(latest.erfLookupError, null);
      assert.strictEqual(latest.isLookingUpErf, false);

      // Select suburb -> 200 resolves parcel and clears ambiguousSuburbs
      mode = '200';
      await act(async () => {
        await latest.handleErfLookup('1234', 'SEA POINT');
      });
      assert.deepStrictEqual(latest.ambiguousSuburbs, []);
      assert.strictEqual(latest.resolvedParcel?.suburb, 'SEA POINT');
      assert.strictEqual(latest.resolvedParcel?.zoning, 'GR4');
      assert.strictEqual(latest.isLookingUpErf, false);

      // 404 clears resolvedParcel, sets caller notFound message, resets loading
      mode = '404';
      await act(async () => {
        await latest.handleErfLookup('9999', 'SEA POINT');
      });
      assert.strictEqual(latest.resolvedParcel, null);
      assert.strictEqual(latest.erfLookupError, 'Not found: 9999 in SEA POINT');
      assert.strictEqual(latest.isLookingUpErf, false);

      // 503 resets loading and sets serviceUnavailable message
      mode = '503';
      await act(async () => {
        await latest.handleErfLookup('9999', '');
      });
      assert.strictEqual(latest.erfLookupError, 'Service unavailable.');
      assert.strictEqual(latest.isLookingUpErf, false);

      // Network error resets loading and sets networkError message
      mode = 'network';
      await act(async () => {
        await latest.handleErfLookup('9999', '');
      });
      assert.strictEqual(latest.erfLookupError, 'Network error.');
      assert.strictEqual(latest.isLookingUpErf, false);
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });

  it('supports optional ambiguousWithSuburbs and function-based serviceUnavailable message builders', async () => {
    const { container, cleanup } = setupDom();
    const root = createRoot(container);

    let mode: '409_suburbs' | '409_empty' | '503_with_msg' | '503_no_msg' = '409_suburbs';
    globalThis.fetch = (async () => {
      if (mode === '409_suburbs') {
        return new Response(JSON.stringify({ suburbs: ['GARDENS', 'WOODSTOCK'] }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (mode === '409_empty') {
        return new Response(JSON.stringify({ suburbs: [] }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (mode === '503_with_msg') {
        return new Response(JSON.stringify({ error: 'Upstream ArcGIS maintenance window' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const customMessages: CommercialErfLookupMessages = {
      ...TEST_MESSAGES,
      ambiguousWithSuburbs: (erf, suburbs) =>
        `Erf ${erf} matched ${suburbs.length} suburbs. Select one below.`,
      serviceUnavailable: (errorMessage) =>
        errorMessage || 'Default cadastre unavailable fallback.',
    };

    let latest!: UseCommercialErfLookupResult;

    function Harness() {
      latest = useCommercialErfLookup({
        erfInput: '4242',
        suburbInput: '',
        messages: customMessages,
      });
      return React.createElement('div', null, latest.erfLookupError ?? 'ok');
    }

    try {
      await act(async () => {
        root.render(React.createElement(Harness));
      });

      // 409 with suburbs populates both ambiguousSuburbs and erfLookupError
      await act(async () => {
        await latest.handleErfLookup('4242', '');
      });
      assert.deepStrictEqual(latest.ambiguousSuburbs, ['GARDENS', 'WOODSTOCK']);
      assert.strictEqual(
        latest.erfLookupError,
        'Erf 4242 matched 2 suburbs. Select one below.'
      );

      // 409 with empty suburbs falls back to ambiguousFallback
      mode = '409_empty';
      await act(async () => {
        await latest.handleErfLookup('4242', '');
      });
      assert.deepStrictEqual(latest.ambiguousSuburbs, []);
      assert.strictEqual(latest.erfLookupError, TEST_MESSAGES.ambiguousFallback);

      // 503 with server error passes errorMessage to serviceUnavailable builder
      mode = '503_with_msg';
      await act(async () => {
        await latest.handleErfLookup('4242', '');
      });
      assert.strictEqual(latest.erfLookupError, 'Upstream ArcGIS maintenance window');

      // 503 without server error passes null to serviceUnavailable builder
      mode = '503_no_msg';
      await act(async () => {
        await latest.handleErfLookup('4242', '');
      });
      assert.strictEqual(latest.erfLookupError, 'Default cadastre unavailable fallback.');
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });
});
