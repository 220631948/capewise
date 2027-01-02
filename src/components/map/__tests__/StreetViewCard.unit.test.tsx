/**
 * ============================================================
 * FILE: src/components/map/__tests__/StreetViewCard.unit.test.tsx
 * PURPOSE:
 *   Unit tests for StreetViewCard verifying resolved Azure API URLs on
 *   Firebase Hosting, distinct image load-failure vs. missing-coverage copy,
 *   cancellation guard after getMapsMediaToken, and accurate Google Street
 *   View lightbox attribution.
 *
 * RESPONSIBILITIES:
 *   - Verify preview and expanded lightbox <img> URLs resolve to the active Azure API origin on Firebase Hosting
 *   - Verify triggering onError on the preview image shows a load-failure message rather than the no-coverage message
 *   - Verify unavailable coverage displays the no-coverage message
 *   - Verify the lightbox footer attributes imagery to Google Street View rather than CoCT municipal registries
 *   - Verify unmounting while getMapsMediaToken is in flight cancels post-await state updates
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/components/map/StreetViewCard.tsx.
 *
 * KEY ELEMENTS:
 *   - StreetViewCard
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/map/StreetViewCard, @/utils/mapsMediaAuth
 *
 * DATA FLOW:
 *   Input: coordinate props, mocked availability + media-token fetch responses, DOM events
 *   Output: DOM assertions on image URLs, error/coverage copy, and lightbox attribution
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created to verify resolved media URLs, load-failure vs. no-coverage copy,
 *     cancelled unmount guard, and Google Street View attribution.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained without network access.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { clearMapsMediaTokenCache } from '@/utils/mapsMediaAuth';

const TEST_STREETVIEW_SIG = 'signed-streetview-card-test-sig';

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(url = 'https://capewise-fd-dev.web.app/app/parcel/123'): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url,
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    HTMLFormElement: g.HTMLFormElement,
    Node: g.Node,
    Element: g.Element,
    Event: g.Event,
    MouseEvent: g.MouseEvent,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
    NodeFilter: g.NodeFilter,
    DocumentFragment: g.DocumentFragment,
    SVGElement: g.SVGElement,
    MutationObserver: g.MutationObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    fetch: globalThis.fetch,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.NodeFilter = dom.window.NodeFilter;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      g.window = prev.window;
      g.document = prev.document;
      g.HTMLElement = prev.HTMLElement;
      g.HTMLFormElement = prev.HTMLFormElement;
      g.Node = prev.Node;
      g.Element = prev.Element;
      g.Event = prev.Event;
      g.MouseEvent = prev.MouseEvent;
      g.CustomEvent = prev.CustomEvent;
      g.EventTarget = prev.EventTarget;
      g.NodeFilter = prev.NodeFilter;
      g.DocumentFragment = prev.DocumentFragment;
      g.SVGElement = prev.SVGElement;
      g.MutationObserver = prev.MutationObserver;
      g.getComputedStyle = prev.getComputedStyle;
      g.requestAnimationFrame = prev.requestAnimationFrame;
      g.cancelAnimationFrame = prev.cancelAnimationFrame;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      globalThis.fetch = prev.fetch;
      dom.window.close();
    },
  };
}

function makeJsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

describe('StreetViewCard', () => {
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

  async function mountCard(options: {
    domUrl?: string;
    available?: boolean;
    fetchImpl?: typeof fetch;
  } = {}) {
    clearMapsMediaTokenCache();
    env = setupDom(options.domUrl);

    const available = options.available ?? true;
    globalThis.fetch =
      options.fetchImpl ??
      ((async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/api/property/streetview-availability')) {
          return makeJsonResponse({ available });
        }
        if (url.includes('/api/maps/media-token')) {
          return makeJsonResponse({ token: TEST_STREETVIEW_SIG, expiresInSeconds: 300 });
        }
        return makeJsonResponse(null, false, 404);
      }) as typeof fetch);

    const [{ createRoot }, { StreetViewCard }] = await Promise.all([
      import('react-dom/client'),
      import('../StreetViewCard'),
    ]);
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(<StreetViewCard lat={-33.9249} lng={18.4241} heading={90} />);
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });

    return { container: env.container, unmount: unmountRoot };
  }

  it('resolves preview and lightbox URLs to Azure API origin on Firebase Hosting and attributes Google Street View', async () => {
    const { container } = await mountCard({
      domUrl: 'https://capewise-fd-dev.web.app/app/parcel/123',
      available: true,
    });

    const previewImg = container.querySelector('img[alt="Street View"]') as HTMLImageElement | null;
    assert.ok(previewImg, 'should render Street View preview image');
    const previewSrc = previewImg.getAttribute('src') ?? '';
    assert.equal(
      previewSrc,
      `https://capewise-fd-dev-api.azurewebsites.net/api/streetview/static?lat=-33.9249&lng=18.4241&heading=90&pitch=0&fov=90&mediaToken=${TEST_STREETVIEW_SIG}`,
    );

    await act(async () => {
      previewImg.dispatchEvent(new env!.dom.window.Event('load'));
    });

    const expandBtn = container.querySelector(
      'button[aria-label="Expand Street View preview"]',
    ) as HTMLButtonElement | null;
    assert.ok(expandBtn, 'should render expand preview button');

    await act(async () => {
      expandBtn.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });

    const lightboxImg = env!.dom.window.document.querySelector(
      'img[alt="Expanded Street View"]',
    ) as HTMLImageElement | null;
    assert.ok(lightboxImg, 'should render expanded Street View image');
    assert.equal(lightboxImg.getAttribute('src'), `${previewSrc}&size=1024x768`);

    const dialogText = env!.dom.window.document.body.textContent ?? '';
    assert.ok(
      dialogText.includes('Google Street View'),
      `expected Google Street View attribution in lightbox footer, got: ${dialogText}`,
    );
    assert.equal(
      dialogText.includes('CoCT municipal registries'),
      false,
      'lightbox footer must not misattribute Street View imagery to CoCT municipal registries',
    );
  });

  it('displays a load-failure message rather than no-coverage text when preview image fails to load', async () => {
    const { container } = await mountCard({
      domUrl: 'https://capewise-fd-dev.web.app/app/parcel/123',
      available: true,
    });

    const previewImg = container.querySelector('img[alt="Street View"]') as HTMLImageElement | null;
    assert.ok(previewImg, 'should render Street View preview image');

    await act(async () => {
      previewImg.dispatchEvent(new env!.dom.window.Event('error'));
    });

    const text = container.textContent ?? '';
    assert.ok(
      text.includes('Street View Failed to Load'),
      `expected load-failure heading, got: ${text}`,
    );
    assert.equal(
      text.includes('No panoramic data collected for this exact coordinate.'),
      false,
      'must not display no-coverage copy on image load failure',
    );
  });

  it('displays the no-coverage message when availability check returns false', async () => {
    const { container } = await mountCard({
      domUrl: 'http://localhost/app/parcel/123',
      available: false,
    });

    const text = container.textContent ?? '';
    assert.ok(text.includes('Street View Unavailable'));
    assert.ok(text.includes('No panoramic data collected for this exact coordinate.'));
    assert.equal(text.includes('Street View Failed to Load'), false);
  });

  it('cancels state updates if unmounted while getMapsMediaToken is pending', async () => {
    let resolveToken: ((res: Response) => void) | null = null;
    const { unmount } = await mountCard({
      domUrl: 'https://capewise-fd-dev.web.app/app/parcel/123',
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/api/property/streetview-availability')) {
          return makeJsonResponse({ available: true });
        }
        if (url.includes('/api/maps/media-token')) {
          return new Promise<Response>((resolve) => {
            resolveToken = resolve;
          });
        }
        return makeJsonResponse(null, false, 404);
      }) as typeof fetch,
    });

    assert.ok(resolveToken, 'expected media token request to be in flight');

    await unmount();
    unmountRoot = null;

    await act(async () => {
      resolveToken?.(makeJsonResponse({ token: TEST_STREETVIEW_SIG, expiresInSeconds: 300 }));
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
  });
});
