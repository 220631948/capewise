/**
 * ============================================================
 * FILE: src/pages/__tests__/BillingReturnPage.unit.test.tsx
 * PURPOSE:
 *   Unit tests for the lightweight /billing/return popup bridge page.
 *   Verifies same-origin postMessage delivery, window.close() invocation,
 *   cancelled return copy, and safe same-tab redirect when window.opener
 *   is unavailable.
 *
 * RESPONSIBILITIES:
 *   - Assert postMessage targets exact window.location.origin with typed payload
 *   - Assert window.close() is called when window.opener is open
 *   - Assert cancelled status posts status='cancelled' and renders cancel copy
 *   - Assert safe relative ?next= redirects when window.opener is null
 *   - Assert unsafe external ?next= URLs are rejected
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/pages/BillingReturnPage.tsx.
 *
 * KEY ELEMENTS:
 *   - JSDOM + MemoryRouter harness with mocked window.opener and window.close
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/BillingReturnPage, @/utils/billingPopupBridge
 *
 * DATA FLOW:
 *   Input: /billing/return query parameters and simulated window.opener state
 *   Output: assertions on postMessage args, window.close(), and rendered UI
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created unit test suite for BillingReturnPage.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { JSDOM } from 'jsdom';
import { BillingReturnPage } from '@/pages/BillingReturnPage';
import { BILLING_RETURN_MESSAGE_TYPE } from '@/utils/billingPopupBridge';

async function withBillingReturnDom(
  initialEntry: string,
  options: {
    opener?: { closed: boolean; postMessage: (msg: unknown, targetOrigin: string) => void } | null;
  },
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    closeCalled: () => boolean;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: `https://capewise.co.za${initialEntry}`,
  });

  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

  let closed = false;
  Object.defineProperty(dom.window, 'opener', {
    value: options.opener ?? null,
    configurable: true,
  });
  (dom.window as unknown as Record<string, unknown>).close = () => {
    closed = true;
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: [initialEntry] },
          React.createElement(
            Routes,
            null,
            React.createElement(Route, {
              path: '/billing/return',
              element: React.createElement(BillingReturnPage),
            }),
            React.createElement(Route, {
              path: '/app/map',
              element: React.createElement('div', { 'data-testid': 'map-fallback-route' }, 'Map Route'),
            })
          )
        )
      );
      await Promise.resolve();
    });

    await fn({ dom, container, closeCalled: () => closed });
  } finally {
    await act(async () => {
      root.unmount();
    });
    g.window = prevWindow;
    g.document = prevDocument;
    g.IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('BillingReturnPage', () => {
  it('posts a same-origin completion message to window.opener and calls window.close()', async () => {
    const messages: Array<{ msg: unknown; origin: string }> = [];
    const mockOpener = {
      closed: false,
      postMessage: (msg: unknown, origin: string) => {
        messages.push({ msg, origin });
      },
    };

    await withBillingReturnDom(
      '/billing/return?status=success&requestKey=parcel-1::TIER_1_FACTUAL',
      { opener: mockOpener },
      async ({ container, closeCalled }) => {
        assert.equal(messages.length, 1, 'must send exactly one postMessage to opener');
        assert.equal(messages[0].origin, 'https://capewise.co.za');
        assert.deepEqual(messages[0].msg, {
          type: BILLING_RETURN_MESSAGE_TYPE,
          status: 'success',
          requestKey: 'parcel-1::TIER_1_FACTUAL',
        });
        assert.equal(closeCalled(), true, 'must call window.close() after notifying opener');
        assert.ok(container.querySelector('[data-testid="billing-return-bridge"]'));
        assert.match(container.textContent || '', /Returning to CapeWise/);
      }
    );
  });

  it('posts status=cancelled and renders cancellation message when cancelled', async () => {
    const messages: Array<{ msg: unknown; origin: string }> = [];
    const mockOpener = {
      closed: false,
      postMessage: (msg: unknown, origin: string) => {
        messages.push({ msg, origin });
      },
    };

    await withBillingReturnDom(
      '/billing/return?status=cancelled',
      { opener: mockOpener },
      async ({ container, closeCalled }) => {
        assert.equal(messages.length, 1);
        assert.deepEqual(messages[0].msg, {
          type: BILLING_RETURN_MESSAGE_TYPE,
          status: 'cancelled',
        });
        assert.equal(closeCalled(), true);
        assert.match(container.textContent || '', /You cancelled checkout/);
      }
    );
  });

  it('navigates to safe relative ?next= path when window.opener is null (same-tab fallback)', async () => {
    await withBillingReturnDom(
      '/billing/return?status=success&next=%2Fapp%2Fmap%3Fbilling_return%3Dsuccess',
      { opener: null },
      async ({ container, closeCalled }) => {
        assert.equal(closeCalled(), false, 'must not close the main tab when opener is null');
        assert.ok(
          container.querySelector('[data-testid="map-fallback-route"]'),
          'must redirect back to safe relative next route in same tab'
        );
      }
    );
  });

  it('ignores unsafe external ?next= URLs and stays on the confirmation view', async () => {
    await withBillingReturnDom(
      '/billing/return?status=success&next=https%3A%2F%2Fevil.example%2Fphish',
      { opener: null },
      async ({ container }) => {
        assert.ok(
          container.querySelector('[data-testid="billing-return-bridge"]'),
          'must reject external next URL and render safe confirmation UI'
        );
      }
    );
  });
});
