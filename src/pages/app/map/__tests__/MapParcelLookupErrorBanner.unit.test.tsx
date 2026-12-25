/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/MapParcelLookupErrorBanner.unit.test.tsx
 * PURPOSE:
 *   Unit tests for MapPage inline parcel lookup error handling and
 *   MapParcelLookupErrorBanner: selection/drawer retention on failure,
 *   stale error clearing on retry/new click, overlap & unmount guards,
 *   role="alert" semantics, >=44px Retry target, and dismiss behavior.
 *
 * RESPONSIBILITIES:
 *   - Verify executeMapParcelLookup preserves selectedErf and drawerOpen on error
 *   - Verify executeMapParcelLookup clears stale error on retry and updates state on success
 *   - Verify overlap guard (isFetchingRef) and unmount guard (isMountedRef)
 *   - Verify MapParcelLookupErrorBanner renders role="alert", >=44px Retry button, and dismiss
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test discovered by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - executeMapParcelLookup, MapParcelLookupErrorBanner
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../MapParcelLookupErrorBanner
 *
 * DATA FLOW:
 *   Input:  Simulated map click coordinates, mock fetchParcel, DOM clicks
 *   Output: Verified state preservation, retry invocation, and ARIA attributes
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created for inline map retry banner and selection retention.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import type { ParcelRecord } from '@/types/domain';
import {
  MapParcelLookupErrorBanner,
  executeMapParcelLookup,
  type ParcelLookupErrorState,
} from '../MapParcelLookupErrorBanner';

const EXISTING_PARCEL = {
  id: 'cct-1001',
  erfNumber: '1001',
  address: '10 Main Rd, Sea Point',
} as unknown as ParcelRecord;

const RETRIED_PARCEL = {
  id: 'cct-2002',
  erfNumber: '2002',
  address: '20 Beach Rd, Green Point',
} as unknown as ParcelRecord;

describe('executeMapParcelLookup', () => {
  it('preserves selectedErf and drawer state on failure and records failed coordinates', async () => {
    let selectedErf: ParcelRecord | null = EXISTING_PARCEL;
    let drawerOpen = true;
    let isFetching = false;
    let lookupError: ParcelLookupErrorState | null = null;
    const isFetchingRef = { current: false };
    const isMountedRef = { current: true };

    const ok = await executeMapParcelLookup({
      lng: 18.4241,
      lat: -33.9249,
      fetchParcel: async () => {
        throw new Error('Upstream cadastre gateway 503');
      },
      isFetchingRef,
      isMountedRef,
      setIsFetchingFeature: (v) => {
        isFetching = v;
      },
      setParcelLookupError: (err) => {
        lookupError = err;
      },
      setSelectedErf: (erf) => {
        selectedErf = erf;
      },
      setDrawerOpen: (open) => {
        drawerOpen = open;
      },
    });

    assert.equal(ok, false);
    assert.equal(isFetching, false);
    assert.equal(isFetchingRef.current, false);
    assert.strictEqual(selectedErf, EXISTING_PARCEL, 'selectedErf must be preserved on failure');
    assert.equal(drawerOpen, true, 'drawerOpen must remain open on failure');
    assert.deepEqual(lookupError, {
      lng: 18.4241,
      lat: -33.9249,
      message: 'Upstream cadastre gateway 503',
    });
  });

  it('clears stale error immediately and updates selection when retry succeeds', async () => {
    let selectedErf: ParcelRecord | null = EXISTING_PARCEL;
    let drawerOpen = false;
    let lookupError: ParcelLookupErrorState | null = {
      lng: 18.4241,
      lat: -33.9249,
      message: 'Temporary failure',
    };
    let successCallbackCalls = 0;
    const errorTransitions: Array<ParcelLookupErrorState | null> = [];
    const isFetchingRef = { current: false };
    const isMountedRef = { current: true };

    const ok = await executeMapParcelLookup({
      lng: 18.4241,
      lat: -33.9249,
      fetchParcel: async () => {
        assert.equal(lookupError, null, 'stale error must be cleared before request resolves');
        return RETRIED_PARCEL;
      },
      isFetchingRef,
      isMountedRef,
      setIsFetchingFeature: () => {},
      setParcelLookupError: (err) => {
        lookupError = err;
        errorTransitions.push(err);
      },
      setSelectedErf: (erf) => {
        selectedErf = erf;
      },
      setDrawerOpen: (open) => {
        drawerOpen = open;
      },
      onSuccess: () => {
        successCallbackCalls += 1;
      },
    });

    assert.equal(ok, true);
    assert.deepEqual(errorTransitions, [null]);
    assert.strictEqual(selectedErf, RETRIED_PARCEL);
    assert.equal(drawerOpen, true);
    assert.equal(successCallbackCalls, 1);
  });

  it('ignores overlapping requests while isFetchingRef is true and skips updates after unmount', async () => {
    let fetchCalls = 0;
    let errorSetCount = 0;
    const isFetchingRef = { current: true };
    const isMountedRef = { current: true };

    const skipped = await executeMapParcelLookup({
      lng: 18.42,
      lat: -33.92,
      fetchParcel: async () => {
        fetchCalls += 1;
        return RETRIED_PARCEL;
      },
      isFetchingRef,
      isMountedRef,
      setIsFetchingFeature: () => {},
      setParcelLookupError: () => {
        errorSetCount += 1;
      },
      setSelectedErf: () => {},
      setDrawerOpen: () => {},
    });

    assert.equal(skipped, false);
    assert.equal(fetchCalls, 0, 'should not invoke fetchParcel while already fetching');
    assert.equal(errorSetCount, 0);

    // Now test unmount guard during an in-flight failure
    isFetchingRef.current = false;
    let selectedUpdates = 0;
    let unmountErrorUpdates = 0;
    const unmountedOk = await executeMapParcelLookup({
      lng: 18.42,
      lat: -33.92,
      fetchParcel: async () => {
        isMountedRef.current = false;
        throw new Error('Late failure after unmount');
      },
      isFetchingRef,
      isMountedRef,
      setIsFetchingFeature: () => {},
      setParcelLookupError: (err) => {
        if (err) unmountErrorUpdates += 1;
      },
      setSelectedErf: () => {
        selectedUpdates += 1;
      },
      setDrawerOpen: () => {},
    });

    assert.equal(unmountedOk, false);
    assert.equal(selectedUpdates, 0);
    assert.equal(unmountErrorUpdates, 0, 'must not set error state after unmount');
    assert.equal(isFetchingRef.current, false);
  });
});

describe('MapParcelLookupErrorBanner', () => {
  it('renders a dismissible role="alert" banner with a >=44px Retry button', () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const g = globalThis as Record<string, unknown>;
    const prev = {
      window: g.window,
      document: g.document,
      EventTarget: g.EventTarget,
      IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    };

    g.window = dom.window;
    g.document = dom.window.document;
    g.EventTarget = dom.window.EventTarget;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);
    let retryClicks = 0;
    let dismissClicks = 0;

    try {
      act(() => {
        root.render(
          <MapParcelLookupErrorBanner
            error={{ lng: 18.4241, lat: -33.9249, message: 'Cadastre timeout' }}
            onRetry={() => {
              retryClicks += 1;
            }}
            onDismiss={() => {
              dismissClicks += 1;
            }}
          />
        );
      });

      const alertEl = container.querySelector('[role="alert"]');
      assert.ok(alertEl, 'expected role="alert" container');
      assert.ok(alertEl.textContent?.includes('Parcel lookup failed'));
      assert.ok(alertEl.textContent?.includes('Cadastre timeout'));

      const retryBtn = (
        Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]
      ).find((b) => b.textContent?.includes('Retry'));
      assert.ok(retryBtn, 'expected Retry button');
      assert.ok(
        retryBtn.className.includes('min-h-[44px]'),
        'Retry button must enforce >=44px touch target'
      );

      act(() => {
        retryBtn.click();
      });
      assert.equal(retryClicks, 1);

      const dismissBtn = container.querySelector(
        'button[aria-label="Dismiss parcel lookup error"]'
      ) as HTMLButtonElement | null;
      assert.ok(dismissBtn, 'expected accessible dismiss button');

      act(() => {
        dismissBtn.click();
      });
      assert.equal(dismissClicks, 1);
    } finally {
      act(() => {
        root.unmount();
      });
      g.window = prev.window;
      g.document = prev.document;
      g.EventTarget = prev.EventTarget;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    }
  });
});
