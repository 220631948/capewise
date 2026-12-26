/**
 * ============================================================
 * FILE: src/hooks/__tests__/useAuthenticatedImageUrl.unit.test.tsx
 * PURPOSE:
 *   Unit tests for useAuthenticatedImageUrl verifying authenticated blob
 *   fetching, object URL lifecycle (creation + revocation on URL change and
 *   unmount), external URL passthrough, and fallback handling on HTTP error.
 *
 * RESPONSIBILITIES:
 *   - Verify /api/* URLs are fetched via fetchWithAuthRetry and rendered as blob URLs
 *   - Verify URL.revokeObjectURL is invoked on unmount and URL change (no leaks)
 *   - Verify external non-/api/ URLs bypass fetch and return directly
 *   - Verify non-OK responses fall back to fallbackUrl and set error state
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for authenticated binary image rendering across
 *   GoogleStreetView, StreetViewCard, and FeaturePopup.
 *
 * KEY ELEMENTS:
 *   - isProtectedApiUrl assertions
 *   - JSDOM React 19 rendering tests for useAuthenticatedImageUrl
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react, react-dom/client, jsdom
 *   - ../useAuthenticatedImageUrl
 *
 * DATA FLOW:
 *   Input:  Protected /api/streetview/static URLs, external URLs, mocked fetch & URL APIs
 *   Output: Rendered object URLs and revocation counts
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for authenticated Street View binary image loading.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { isProtectedApiUrl, useAuthenticatedImageUrl } from '../useAuthenticatedImageUrl';

function setupJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('app')!,
    cleanup: () => {
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      dom.window.close();
    },
  };
}

function Harness({ url, fallbackUrl }: { url: string | null; fallbackUrl?: string }) {
  const { objectUrl, loading, error } = useAuthenticatedImageUrl(url, { fallbackUrl });
  return React.createElement(
    'div',
    {
      'data-testid': 'probe',
      'data-src': objectUrl ?? '',
      'data-loading': String(loading),
      'data-error': error ?? '',
    },
    objectUrl ? React.createElement('img', { src: objectUrl, alt: 'preview' }) : null,
  );
}

describe('useAuthenticatedImageUrl', () => {
  it('identifies /api/* URLs as protected and external URLs as unprotected', () => {
    assert.equal(isProtectedApiUrl('/api/streetview/static?lat=-33.9&lng=18.4'), true);
    assert.equal(isProtectedApiUrl('https://images.unsplash.com/photo-123'), false);
  });

  it('fetches protected /api/* image as blob, creates object URL, and revokes on URL change and unmount', async () => {
    const env = setupJsdom();
    const root = createRoot(env.container);
    const prevFetch = globalThis.fetch;
    const prevCreateObjectURL = URL.createObjectURL;
    const prevRevokeObjectURL = URL.revokeObjectURL;

    const fetchedUrls: string[] = [];
    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    let counter = 0;

    URL.createObjectURL = () => {
      counter += 1;
      const handle = `blob:capewise-test-${counter}`;
      createdUrls.push(handle);
      return handle;
    };
    URL.revokeObjectURL = (handle: string) => {
      revokedUrls.push(handle);
    };

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      fetchedUrls.push(typeof input === 'string' ? input : input.toString());
      return new Response(new Blob(['png-bytes'], { type: 'image/png' }), {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    }) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(Harness, {
            url: '/api/streetview/static?lat=-33.9249&lng=18.4241&size=600x400',
          }),
        );
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });

      const probe = env.container.querySelector('[data-testid="probe"]');
      assert.equal(fetchedUrls.length, 1);
      assert.equal(fetchedUrls[0], '/api/streetview/static?lat=-33.9249&lng=18.4241&size=600x400');
      assert.equal(probe?.getAttribute('data-src'), 'blob:capewise-test-1');
      assert.equal(revokedUrls.length, 0);

      // Change URL -> must revoke previous object URL and create a new one
      await act(async () => {
        root.render(
          React.createElement(Harness, {
            url: '/api/streetview/static?lat=-33.9300&lng=18.4300&size=600x400',
          }),
        );
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });

      assert.deepEqual(revokedUrls, ['blob:capewise-test-1']);
      assert.equal(probe?.getAttribute('data-src'), 'blob:capewise-test-2');

      // Unmount -> must revoke the second object URL
      await act(async () => {
        root.unmount();
      });
      assert.deepEqual(revokedUrls, ['blob:capewise-test-1', 'blob:capewise-test-2']);
      assert.equal(createdUrls.length, 2);
    } finally {
      globalThis.fetch = prevFetch;
      URL.createObjectURL = prevCreateObjectURL;
      URL.revokeObjectURL = prevRevokeObjectURL;
      env.cleanup();
    }
  });

  it('passes external non-/api/ URLs directly without calling fetch', async () => {
    const env = setupJsdom();
    const root = createRoot(env.container);
    const prevFetch = globalThis.fetch;
    let fetchCount = 0;

    globalThis.fetch = (async () => {
      fetchCount += 1;
      return new Response(null, { status: 200 });
    }) as typeof fetch;

    try {
      const externalUrl = 'https://images.unsplash.com/photo-1580587771525-78b9dba3b914?w=600';
      await act(async () => {
        root.render(React.createElement(Harness, { url: externalUrl }));
      });
      const probe = env.container.querySelector('[data-testid="probe"]');
      assert.equal(probe?.getAttribute('data-src'), externalUrl);
      assert.equal(fetchCount, 0);
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      env.cleanup();
    }
  });

  it('falls back to fallbackUrl when protected image request returns 401', async () => {
    const env = setupJsdom();
    const root = createRoot(env.container);
    const prevFetch = globalThis.fetch;

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ error: 'missing bearer token' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })) as typeof fetch;

    try {
      const fallbackUrl = 'https://images.unsplash.com/fallback';
      await act(async () => {
        root.render(
          React.createElement(Harness, {
            url: '/api/streetview/static?lat=-33.9249&lng=18.4241',
            fallbackUrl,
          }),
        );
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 15));
      });

      const probe = env.container.querySelector('[data-testid="probe"]');
      assert.equal(probe?.getAttribute('data-src'), fallbackUrl);
      assert.match(probe?.getAttribute('data-error') ?? '', /401/);
    } finally {
      await act(async () => {
        root.unmount();
      });
      globalThis.fetch = prevFetch;
      env.cleanup();
    }
  });
});
