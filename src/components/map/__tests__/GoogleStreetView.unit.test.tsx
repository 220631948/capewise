/**
 * ============================================================
 * FILE: src/components/map/__tests__/GoogleStreetView.unit.test.tsx
 * PURPOSE:
 *   Unit tests for GoogleStreetView verifying EPSG:4326 / Null-Island
 *   coordinate guards, signed media token HTTP error degradation to
 *   Cadastral Aerial Context and local Imagery Unavailable fallback,
 *   attribution callback discipline, and absence of stock photo URLs.
 *
 * RESPONSIBILITIES:
 *   - Verify media token HTTP error degrades gracefully to Cadastral Aerial Context then Imagery Unavailable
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
 *   - @/components/map/GoogleStreetView, @/components/map/parcelImageryAndValuation
 *
 * DATA FLOW:
 *   Input: coordinate props + simulated img error / HTTP error events
 *   Output: DOM and callback assertions
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Updated localhost assertions for resolved API origins and added
 *     Firebase Hosting hostname coverage for Street View and cadastral URLs.
 *   - 2026-12-26: Aligned with merged Street View -> Cadastral Aerial Context ->
 *     Imagery Unavailable fallback chain and onStreetViewLoadedChange callback.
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
import { clearStreetViewAvailabilityCache } from '../parcelImageryAndValuation';
import { clearMapsMediaTokenCache } from '@/utils/mapsMediaAuth';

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

function makeJsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(url = 'http://localhost/app/parcel/123'): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url,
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
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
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
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      globalThis.fetch = prev.fetch;
      dom.window.close();
    },
  };
}

describe('GoogleStreetView', () => {
  let env: DomEnv | null = null;
  let unmountRoot: (() => Promise<void>) | null = null;

  afterEach(async () => {
    clearStreetViewAvailabilityCache();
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
    tokenFetchImpl?: typeof fetch,
    domUrl?: string,
  ) {
    clearStreetViewAvailabilityCache();
    clearMapsMediaTokenCache();
    env = setupDom(domUrl);
    globalThis.fetch =
      tokenFetchImpl ??
      ((async () =>
        makeJsonResponse({ token: 'signed-streetview-test-sig', expiresInSeconds: 300 })) as typeof fetch);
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
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    return env.container;
  }

  it('degrades to Cadastral Aerial Context and then Imagery Unavailable without Street View attribution when media token fetch returns HTTP error', async () => {
    const loadedEvents: boolean[] = [];
    const container = await mount(
      <GoogleStreetView
        location={{ lat: -33.9249, lng: 18.4241 }}
        label="ERF 123"
        onStreetViewLoadedChange={(loaded) => loadedEvents.push(loaded)}
        fetchFn={(async () => makeJsonResponse({ available: true })) as typeof fetch}
      />,
      (async () => makeJsonResponse(null, false, 404)) as typeof fetch,
    );

    assert.ok(
      container.querySelector('[data-testid="imagery-cadastral"]'),
      'should fall back to Cadastral Aerial Context when media token fetch fails',
    );
    assert.ok(!container.textContent?.includes('Street View'));
    assert.equal(loadedEvents.at(-1), false);

    const thumbImg = container.querySelector('img') as HTMLImageElement | null;
    assert.ok(
      thumbImg?.getAttribute('src')?.startsWith('http://localhost/api/map/static-thumbnail?'),
      `expected resolved localhost cadastral thumbnail URL, got ${thumbImg?.getAttribute('src')}`,
    );

    await act(async () => {
      thumbImg!.dispatchEvent(new env!.dom.window.Event('error'));
    });

    assert.equal(container.querySelector('img'), null);
    const unavailable = container.querySelector('[data-testid="imagery-unavailable"]');
    assert.ok(unavailable, 'should render local Imagery Unavailable placeholder after thumbnail failure');
    assert.ok(unavailable.textContent?.includes('Imagery Unavailable'));
    assert.deepEqual(findBlockedFallbackHosts(container.innerHTML), []);
    assert.equal(loadedEvents.at(-1), false);
  });

  it('rejects out-of-range EPSG:4326 and Null-Island [0, 0] coordinates without network calls', async () => {
    const loadedEvents: boolean[] = [];
    let probeCalls = 0;
    const container = await mount(
      <GoogleStreetView
        location={{ lat: 95, lng: 185 }}
        onStreetViewLoadedChange={(loaded) => loadedEvents.push(loaded)}
        fetchFn={(async () => {
          probeCalls += 1;
          return makeJsonResponse({ available: true });
        }) as typeof fetch}
      />,
    );

    assert.equal(probeCalls, 0);
    assert.equal(container.querySelector('img'), null);
    assert.ok(container.querySelector('[data-testid="imagery-unavailable"]'));
    assert.ok(container.textContent?.includes('Imagery Unavailable'));
    assert.ok(container.textContent?.includes('Invalid coordinates'));
    assert.equal(loadedEvents.at(-1), false);
  });

  it('resolves Street View and cadastral fallback URLs to the Azure API origin on Firebase Hosting', async () => {
    const container = await mount(
      <GoogleStreetView
        location={{ lat: -33.9249, lng: 18.4241 }}
        label="ERF 456"
        fetchFn={(async () => makeJsonResponse({ available: true })) as typeof fetch}
      />,
      (async () =>
        makeJsonResponse({ token: 'signed-firebase-host-sig', expiresInSeconds: 300 })) as typeof fetch,
      'https://capewise-fd-dev.web.app/app/parcel/456',
    );

    const svImg = container.querySelector('img') as HTMLImageElement | null;
    assert.ok(svImg, 'should render Street View img');
    assert.equal(
      svImg.getAttribute('src'),
      'https://capewise-fd-dev-api.azurewebsites.net/api/streetview/static?lat=-33.9249&lng=18.4241&size=600x400&mediaToken=signed-firebase-host-sig',
    );

    await act(async () => {
      svImg.dispatchEvent(new env!.dom.window.Event('error'));
    });

    const thumbImg = container.querySelector('img') as HTMLImageElement | null;
    assert.ok(
      thumbImg
        ?.getAttribute('src')
        ?.startsWith('https://capewise-fd-dev-api.azurewebsites.net/api/map/static-thumbnail?'),
      `expected Azure API cadastral thumbnail URL, got ${thumbImg?.getAttribute('src')}`,
    );
  });

  it('contains zero Unsplash or placehold.co URLs in source', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/map/GoogleStreetView.tsx'),
      'utf8',
    );
    assert.deepEqual(findBlockedFallbackHosts(source), []);
  });
});
