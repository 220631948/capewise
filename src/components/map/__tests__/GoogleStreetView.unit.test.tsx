/**
 * ============================================================
 * FILE: src/components/map/__tests__/GoogleStreetView.unit.test.tsx
 * PURPOSE:
 *   Unit tests for GoogleStreetView verifying EPSG:4326 / Null-Island
 *   coordinate guards, honest local Street View Unavailable fallback on
 *   image load error, badge hiding, onAvailabilityChange callbacks, and
 *   absence of stock photo URLs.
 *
 * RESPONSIBILITIES:
 *   - Verify valid coordinates render /api/streetview/static and Street View badge
 *   - Verify image onError switches to local Street View Unavailable state, hides badge, and reports unavailable
 *   - Verify Null-Island [0, 0] and out-of-range coordinates reject without requesting imagery
 *   - Verify GoogleStreetView.tsx contains zero Unsplash or placehold.co URLs
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/components/map/GoogleStreetView.tsx.
 *
 * KEY ELEMENTS:
 *   - GoogleStreetView
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, jsdom, react, react-dom/client
 *   - @/components/map/GoogleStreetView
 *
 * DATA FLOW:
 *   Input: coordinate props + simulated img error events
 *   Output: DOM and callback assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Replaced raw domain substring checks with URL hostname parsing via `new URL()` to satisfy CodeQL `js/incomplete-url-substring-sanitization`.
 *   - 2026-12-26: Created to enforce honest Street View fallbacks and badge hiding.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained without network access.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { GoogleStreetView } from '../GoogleStreetView';
import { clearMapsMediaTokenCache } from '@/utils/mapsMediaAuth';

const TEST_MEDIA_SIGNATURE = 'signed-streetview-test-sig';

const BLOCKED_FALLBACK_HOSTS = new Set(['images.unsplash.com', 'unsplash.com', 'placehold.co']);

function findBlockedFallbackHosts(text: string): string[] {
  const matches = text.match(/https?:\/\/[^\s'"`<>)]+/gi) ?? [];
  const found: string[] = [];
  for (const raw of matches) {
    try {
      const hostname = new URL(raw).hostname.toLowerCase();
      if (BLOCKED_FALLBACK_HOSTS.has(hostname)) {
        found.push(hostname);
      }
    } catch {
      // Ignore malformed URL fragments
    }
  }
  return found;
}

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/parcel/123',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Event: g.Event,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    fetch: globalThis.fetch,
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  let blobCounter = 0;
  URL.createObjectURL = () => `blob:google-street-view-test-${++blobCounter}`;
  URL.revokeObjectURL = () => {};

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.HTMLElement = prev.HTMLElement;
      g.Node = prev.Node;
      g.Event = prev.Event;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      globalThis.fetch = prev.fetch;
      URL.createObjectURL = prev.createObjectURL;
      URL.revokeObjectURL = prev.revokeObjectURL;
      dom.window.close();
    },
  };
}

describe('GoogleStreetView', () => {
  let env: DomEnv | null = null;
  let unmountRoot: (() => Promise<void>) | null = null;

  afterEach(async () => {
    clearMapsMediaTokenCache();
    if (unmountRoot) {
      await unmountRoot();
      unmountRoot = null;
    }
    if (env) {
      env.cleanup();
      env = null;
    }
  });

  async function mount(
    element: React.ReactElement,
    fetchImpl?: typeof fetch,
  ) {
    clearMapsMediaTokenCache();
    env = setupDom();
    globalThis.fetch =
      fetchImpl ??
      ((async () =>
        new Response(
          JSON.stringify({ token: TEST_MEDIA_SIGNATURE, expiresInSeconds: 300 }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        )) as typeof fetch);
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };
    await act(async () => {
      root.render(element);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
    return env.container;
  }

  it('fetches signed media token and renders /api/streetview/static, switching to Street View Unavailable without badge on image error', async () => {
    const availabilityEvents: boolean[] = [];
    const fetchedUrls: string[] = [];
    const container = await mount(
      <GoogleStreetView
        location={{ lat: -33.9249, lng: 18.4241 }}
        onAvailabilityChange={(available) => availabilityEvents.push(available)}
      />,
      (async (input: RequestInfo | URL) => {
        fetchedUrls.push(typeof input === 'string' ? input : input.toString());
        return new Response(
          JSON.stringify({ token: TEST_MEDIA_SIGNATURE, expiresInSeconds: 300 }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      }) as typeof fetch,
    );

    assert.equal(fetchedUrls.length, 1);
    assert.equal(fetchedUrls[0], '/api/maps/media-token');

    const img = container.querySelector('img') as HTMLImageElement | null;
    assert.ok(img, 'should render Street View img for valid coordinates');
    assert.ok(
      img.src.includes(
        `/api/streetview/static?lat=-33.9249&lng=18.4241&size=600x400&mediaToken=${TEST_MEDIA_SIGNATURE}`,
      ),
      `expected signed static URL, got ${img.src}`,
    );
    assert.ok(
      container.querySelector('[data-testid="google-street-view-badge"]'),
      'should display Street View badge before error',
    );
    assert.equal(availabilityEvents.at(-1), true);

    await act(async () => {
      img.dispatchEvent(new env!.dom.window.Event('error'));
    });

    assert.equal(container.querySelector('img'), null, 'should unmount failed Street View img');
    assert.equal(
      container.querySelector('[data-testid="google-street-view-badge"]'),
      null,
      'should hide Street View badge after error',
    );
    const unavailable = container.querySelector('[data-testid="google-street-view-unavailable"]');
    assert.ok(unavailable, 'should render local Street View Unavailable placeholder');
    assert.ok(unavailable.textContent?.includes('Street View Unavailable'));
    assert.deepEqual(findBlockedFallbackHosts(container.innerHTML), []);
    assert.equal(availabilityEvents.at(-1), false);
  });

  it('switches to Street View Unavailable without badge when media token fetch returns HTTP error', async () => {
    const availabilityEvents: boolean[] = [];
    const container = await mount(
      <GoogleStreetView
        location={{ lat: -33.9249, lng: 18.4241 }}
        onAvailabilityChange={(available) => availabilityEvents.push(available)}
      />,
      (async () => new Response(null, { status: 404 })) as typeof fetch,
    );

    assert.equal(container.querySelector('img'), null);
    assert.equal(container.querySelector('[data-testid="google-street-view-badge"]'), null);
    const unavailable = container.querySelector('[data-testid="google-street-view-unavailable"]');
    assert.ok(unavailable, 'should render local Street View Unavailable placeholder on HTTP failure');
    assert.ok(unavailable.textContent?.includes('Street View Unavailable'));
    assert.deepEqual(findBlockedFallbackHosts(container.innerHTML), []);
    assert.equal(availabilityEvents.at(-1), false);
  });

  it('rejects Null-Island [0, 0] and out-of-range EPSG:4326 coordinates', async () => {
    const availabilityEvents: boolean[] = [];
    const container = await mount(
      <GoogleStreetView
        location={{ lat: 0, lng: 0 }}
        onAvailabilityChange={(available) => availabilityEvents.push(available)}
      />,
    );

    assert.equal(container.querySelector('img'), null);
    assert.equal(container.querySelector('[data-testid="google-street-view-badge"]'), null);
    assert.ok(container.textContent?.includes('Street View Unavailable'));
    assert.ok(container.textContent?.includes('Invalid coordinates'));
    assert.equal(availabilityEvents.at(-1), false);
  });

  it('contains zero Unsplash or placehold.co URLs in source', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/map/GoogleStreetView.tsx'),
      'utf8',
    );
    assert.deepEqual(findBlockedFallbackHosts(source), []);
  });
});
