/**
 * ============================================================
 * FILE: src/components/ui/__tests__/ParcelSectionStatusCard.unit.test.tsx
 * PURPOSE:
 *   Unit tests for ParcelSectionStatusCard covering all non-ready status
 *   variants (empty, loading, slow loading, unauthorized, forbidden,
 *   offline, and error) plus interactive Retry button behavior and
 *   44px touch-target sizing.
 *
 * RESPONSIBILITIES:
 *   - Verify empty, loading (with/without slow notice), unauthorized,
 *     forbidden, offline, and error cards render expected copy and ARIA.
 *   - Verify error card carries role="alert".
 *   - Verify offline and error Retry buttons carry min-h-[44px] and invoke
 *     onRetry when clicked.
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for shared parcel inspector status card primitive.
 *
 * KEY ELEMENTS:
 *   - JSDOM React 19 interactive rendering tests for ParcelSectionStatusCard
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:test, node:assert/strict
 *   - ../ParcelSectionStatusCard
 *
 * DATA FLOW:
 *   Input:  ParcelSectionStatusState variants, messages, onRetry spy
 *   Output: DOM assertions on copy, ARIA attributes, classes, and click callbacks
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created unit tests for ParcelSectionStatusCard.
 * ============================================================
 */

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ParcelSectionStatusCard,
  type ParcelSectionStatusMessages,
} from '../ParcelSectionStatusCard';

const MESSAGES: ParcelSectionStatusMessages = {
  empty: 'Missing parcel coordinates.',
  slow: 'Register is responding slowly — still working…',
  unauthorized: 'Sign in to inspect this parcel.',
  forbidden: 'Your account does not have access.',
  offline: 'You appear to be offline.',
};

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  (globalThis as unknown as { window: unknown }).window = dom.window;
  (globalThis as unknown as { document: unknown }).document = dom.window.document;
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      (globalThis as unknown as { window: unknown }).window = prevWindow;
      (globalThis as unknown as { document: unknown }).document = prevDocument;
    },
  };
}

test('ParcelSectionStatusCard renders empty, loading, slow loading, unauthorized, and forbidden states', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  try {
    // empty
    await act(async () => {
      root.render(
        React.createElement(ParcelSectionStatusCard, {
          state: { kind: 'empty' },
          onRetry: () => {},
          messages: MESSAGES,
        }),
      );
    });
    assert.ok(container.textContent?.includes(MESSAGES.empty!));

    // loading (not slow)
    await act(async () => {
      root.render(
        React.createElement(ParcelSectionStatusCard, {
          state: { kind: 'loading', slow: false },
          onRetry: () => {},
          messages: MESSAGES,
        }),
      );
    });
    const loadingEl = container.querySelector('[aria-busy="true"][aria-live="polite"]');
    assert.ok(loadingEl, 'loading card must have aria-busy="true" and aria-live="polite"');
    assert.equal(container.querySelectorAll('.animate-pulse').length, 3);
    assert.ok(!container.textContent?.includes(MESSAGES.slow!));

    // loading (slow)
    await act(async () => {
      root.render(
        React.createElement(ParcelSectionStatusCard, {
          state: { kind: 'loading', slow: true },
          onRetry: () => {},
          messages: MESSAGES,
        }),
      );
    });
    assert.ok(container.textContent?.includes(MESSAGES.slow!));

    // unauthorized
    await act(async () => {
      root.render(
        React.createElement(ParcelSectionStatusCard, {
          state: { kind: 'unauthorized' },
          onRetry: () => {},
          messages: MESSAGES,
        }),
      );
    });
    assert.ok(container.textContent?.includes(MESSAGES.unauthorized));
    assert.equal(container.querySelector('button'), null);

    // forbidden
    await act(async () => {
      root.render(
        React.createElement(ParcelSectionStatusCard, {
          state: { kind: 'forbidden' },
          onRetry: () => {},
          messages: MESSAGES,
        }),
      );
    });
    assert.ok(container.textContent?.includes(MESSAGES.forbidden));
    assert.equal(container.querySelector('button'), null);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('ParcelSectionStatusCard renders offline and role="alert" error cards with min-h-[44px] Retry buttons', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);
  let retryCalls = 0;

  try {
    // offline
    await act(async () => {
      root.render(
        React.createElement(ParcelSectionStatusCard, {
          state: { kind: 'offline' },
          onRetry: () => {
            retryCalls += 1;
          },
          messages: MESSAGES,
        }),
      );
    });
    assert.ok(container.textContent?.includes(MESSAGES.offline));
    const offlineButton = container.querySelector('button');
    assert.ok(offlineButton, 'offline card must render Retry button');
    assert.ok(
      offlineButton.className.includes('min-h-[44px]'),
      'offline Retry button must enforce min-h-[44px]',
    );
    await act(async () => {
      offlineButton.click();
    });
    assert.equal(retryCalls, 1);

    // error
    await act(async () => {
      root.render(
        React.createElement(ParcelSectionStatusCard, {
          state: { kind: 'error', message: 'Service unavailable (503).' },
          onRetry: () => {
            retryCalls += 1;
          },
          messages: MESSAGES,
        }),
      );
    });
    const alertEl = container.querySelector('[role="alert"]');
    assert.ok(alertEl, 'error card must have role="alert"');
    assert.ok(alertEl.textContent?.includes('Service unavailable (503).'));
    const errorButton = alertEl.querySelector('button');
    assert.ok(errorButton, 'error card must render Retry button');
    assert.ok(
      errorButton.className.includes('min-h-[44px]'),
      'error Retry button must enforce min-h-[44px]',
    );
    await act(async () => {
      errorButton.click();
    });
    assert.equal(retryCalls, 2);
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
