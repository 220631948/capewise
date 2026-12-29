/**
 * ============================================================
 * FILE: src/hooks/__tests__/useCommercialCapabilities.unit.test.tsx
 * PURPOSE:
 *   Unit tests for useCommercialCapabilities verifying session caching,
 *   pre-launch mode detection, graceful network error fallback, and
 *   open-redirect sanitization on fallbackRoute.
 *
 * RESPONSIBILITIES:
 *   - Verify GET /api/commercial/capabilities is fetched once and cached per session
 *   - Verify checkoutEnabled: false transitions cleanly without throwing
 *   - Verify network/HTTP failures fall back safely to checkoutEnabled: true
 *   - Verify unsafe fallbackRoute values are sanitized back to '/pilot'
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/hooks/useCommercialCapabilities.ts.
 *
 * KEY ELEMENTS:
 *   - useCommercialCapabilities, resetCommercialCapabilitiesCache
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/hooks/useCommercialCapabilities
 *
 * DATA FLOW:
 *   Input: mocked fetch responses for /api/commercial/capabilities
 *   Output: assertions on rendered capability state and fetch call counts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit test suite.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  resetCommercialCapabilitiesCache,
  useCommercialCapabilities,
} from '@/hooks/useCommercialCapabilities';

function CapabilityProbe() {
  const { checkoutEnabled, fallbackRoute, isLoading } = useCommercialCapabilities();
  return React.createElement(
    'div',
    { 'data-testid': 'cap-probe' },
    JSON.stringify({ checkoutEnabled, fallbackRoute, isLoading })
  );
}

async function withCapabilityDom(
  fetchImpl: typeof fetch,
  fn: (ctx: { container: HTMLElement; rerenderProbe: () => Promise<void> }) => Promise<void>
): Promise<void> {
  resetCommercialCapabilitiesCache();
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevFetch = globalThis.fetch;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.fetch = fetchImpl;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const renderProbe = async () => {
    await act(async () => {
      root.render(React.createElement(CapabilityProbe));
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  };

  try {
    await renderProbe();
    await fn({ container, rerenderProbe: renderProbe });
  } finally {
    await act(async () => {
      root.unmount();
    });
    resetCommercialCapabilitiesCache();
    globalThis.fetch = prevFetch;
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('useCommercialCapabilities', () => {
  it('fetches GET /api/commercial/capabilities once per session and returns checkoutEnabled: false', async () => {
    let fetchCount = 0;
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      assert.ok(url.includes('/api/commercial/capabilities'));
      fetchCount += 1;
      return new Response(
        JSON.stringify({ checkoutEnabled: false, fallbackRoute: '/pilot' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };

    await withCapabilityDom(mockFetch, async ({ container, rerenderProbe }) => {
      const parsed = JSON.parse(container.textContent || '{}');
      assert.deepEqual(parsed, {
        checkoutEnabled: false,
        fallbackRoute: '/pilot',
        isLoading: false,
      });
      assert.equal(fetchCount, 1);

      await rerenderProbe();
      assert.equal(fetchCount, 1, 'subsequent mounts in the same session must reuse cached result');
    });
  });

  it('fails gracefully on network errors without breaking rendering', async () => {
    const mockFetch: typeof fetch = async () => {
      throw new Error('Network offline');
    };

    await withCapabilityDom(mockFetch, async ({ container }) => {
      const parsed = JSON.parse(container.textContent || '{}');
      assert.deepEqual(parsed, {
        checkoutEnabled: true,
        fallbackRoute: '/pilot',
        isLoading: false,
      });
    });
  });

  it('sanitizes unsafe fallbackRoute values back to /pilot', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({ checkoutEnabled: false, fallbackRoute: '//evil.example/phish' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );

    await withCapabilityDom(mockFetch, async ({ container }) => {
      const parsed = JSON.parse(container.textContent || '{}');
      assert.deepEqual(parsed, {
        checkoutEnabled: false,
        fallbackRoute: '/pilot',
        isLoading: false,
      });
    });
  });
});
