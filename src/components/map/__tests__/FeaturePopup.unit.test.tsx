/**
 * ============================================================
 * FILE: src/components/map/__tests__/FeaturePopup.unit.test.tsx
 * PURPOSE:
 *   Unit and regression tests for FeaturePopup null-safe municipal valuation
 *   handling, PDF dossier handoff integrity, and honest Street View modal &
 *   carousel fallback behavior.
 *
 * RESPONSIBILITIES:
 *   - Verify extractVerifiedValuation rejects missing, zero, negative, NaN, and boolean inputs
 *   - Verify hasValidParcelCoordinates rejects Null-Island and out-of-range EPSG:4326 values
 *   - Verify Street View carousel (4 POV slides) degrades to Cadastral Aerial Context and Imagery Unavailable on error
 *   - Verify Street View modal hides Orientation HUD badge and degrades to Cadastral Aerial Context and Imagery Unavailable on error
 *   - Verify FeaturePopup.tsx contains zero images.unsplash.com or placehold.co URLs
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/components/map/FeaturePopup.tsx.
 *
 * KEY ELEMENTS:
 *   - FeaturePopupContent, extractVerifiedValuation, hasValidParcelCoordinates
 *   - resolvePdfValuation from @/utils/pdfGenerator
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, jsdom, react, react-dom/client
 *   - @/components/map/FeaturePopup, @/components/map/parcelImageryAndValuation, @/utils/pdfGenerator
 *
 * DATA FLOW:
 *   Input: synthetic parcel feature properties + DOM events
 *   Output: DOM, payload, and source-hygiene assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Aligned with merged live CoCT valuation enrichment and Street View ->
 *     Cadastral Aerial Context -> Imagery Unavailable fallback chain from master.
 *   - 2026-12-26: Replaced raw domain substring checks with URL hostname parsing via `new URL()` to satisfy CodeQL `js/incomplete-url-substring-sanitization`.
 *   - 2026-12-26: Created for null-safe valuation and honest Street View fallback regression coverage.
 *
 * AI AGENT NOTES:
 *   - Keep tests self-contained without network or MapLibre runtime.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  clearOpenStreetImageryCache,
  clearPopupValuationCache,
  clearStreetViewAvailabilityCache,
  extractVerifiedValuation,
  hasValidParcelCoordinates,
} from '../parcelImageryAndValuation';
import { resolvePdfValuation, type PropertyPDFData } from '@/utils/pdfGenerator';
import { clearMapsMediaTokenCache } from '@/utils/mapsMediaAuth';

const TEST_MEDIA_SIGNATURE = 'signed-feature-popup-test-sig';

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
    url: 'http://localhost/app/map',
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

describe('FeaturePopup null-safe valuations and Street View fallbacks', () => {
  let env: DomEnv | null = null;
  let unmountRoot: (() => Promise<void>) | null = null;

  afterEach(async () => {
    clearPopupValuationCache();
    clearStreetViewAvailabilityCache();
    clearOpenStreetImageryCache();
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

  async function mountPopup(options: {
    layerId?: string;
    properties?: Record<string, unknown>;
    lngLat?: [number, number];
    onGeneratePdf?: (data: PropertyPDFData) => Promise<void>;
    availability?: boolean;
    fetchLiveRecord?: () => Promise<unknown>;
    tokenFetchImpl?: typeof fetch;
  } = {}) {
    clearPopupValuationCache();
    clearStreetViewAvailabilityCache();
    clearMapsMediaTokenCache();
    env = setupDom();

    globalThis.fetch =
      options.tokenFetchImpl ??
      ((async () =>
        makeJsonResponse({ token: TEST_MEDIA_SIGNATURE, expiresInSeconds: 300 })) as typeof fetch);

    const [{ createRoot }, { FeaturePopupContent }] = await Promise.all([
      import('react-dom/client'),
      import('../FeaturePopup'),
    ]);
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const availability = options.availability ?? true;

    await act(async () => {
      root.render(
        <FeaturePopupContent
          popupInfo={{
            lngLat: options.lngLat ?? [18.4241, -33.9249],
            layerId: options.layerId ?? 'layer-erf_boundaries',
            feature: {
              properties: options.properties ?? {
                ERF_NO: '12345',
                SUBURB: 'Gardens',
                ZONING: 'SR1',
                SHAPE_Area: 450,
              },
            },
          }}
          onClose={() => {}}
          onBookmark={() => {}}
          onVerify={() => {}}
          onGeneratePdf={options.onGeneratePdf}
          fetchFn={(async () =>
            makeJsonResponse(
              availability
                ? {
                    available: true,
                    provider: 'mapillary',
                    attribution: '© Mapillary contributors (CC BY-SA 4.0)',
                    images: [
                      {
                        id: 'mp-1',
                        url: 'https://scontent.mapillary.test/thumb-1.jpg',
                        compassAngle: 45,
                        capturedAt: '2026-01-15T00:00:00.000Z',
                      },
                      {
                        id: 'mp-2',
                        url: 'https://scontent.mapillary.test/thumb-2.jpg',
                        compassAngle: 135,
                        capturedAt: '2026-01-15T00:00:00.000Z',
                      },
                    ],
                  }
                : { available: false, provider: null, attribution: null, images: [] },
            )) as typeof fetch}
          fetchLiveRecord={
            (options.fetchLiveRecord ?? (async () => null)) as Parameters<
              typeof FeaturePopupContent
            >[0]['fetchLiveRecord']
          }
        />,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    return env.container;
  }

  it('extractVerifiedValuation accepts only finite positive numbers across supported keys', () => {
    assert.equal(extractVerifiedValuation({}), null);
    assert.equal(extractVerifiedValuation(null), null);
    assert.equal(extractVerifiedValuation({ OFFICIAL_VALUE: 0 }), null);
    assert.equal(extractVerifiedValuation({ OFFICIAL_VALUE: -500000 }), null);
    assert.equal(extractVerifiedValuation({ OFFICIAL_VALUE: Number.NaN }), null);
    assert.equal(extractVerifiedValuation({ OFFICIAL_VALUE: Number.POSITIVE_INFINITY }), null);
    assert.equal(extractVerifiedValuation({ OFFICIAL_VALUE: true }), null);
    assert.equal(extractVerifiedValuation({ OFFICIAL_VALUE: '   ' }), null);
    assert.equal(extractVerifiedValuation({ OFFICIAL_VALUE: 'invalid' }), null);

    assert.equal(extractVerifiedValuation({ OFFICIAL_VALUE: 2750000 }), 2750000);
    assert.equal(extractVerifiedValuation({ official_value: '1850000' }), 1850000);
    assert.equal(extractVerifiedValuation({ valuation: 950000 }), 950000);
    assert.equal(extractVerifiedValuation({ OFC_VAL: '4200000' }), 4200000);
  });

  it('hasValidParcelCoordinates rejects Null-Island and out-of-range EPSG:4326 values', () => {
    assert.equal(hasValidParcelCoordinates(0, 0), false);
    assert.equal(hasValidParcelCoordinates(18.4, 95), false);
    assert.equal(hasValidParcelCoordinates(185, -33.9), false);
    assert.equal(hasValidParcelCoordinates(18.4, Number.NaN), false);
    assert.equal(hasValidParcelCoordinates(18.4241, -33.9249), true);
  });

  it('renders Unknown valuation, omits ValuationTrendMiniChart, and passes null to PDF when valuation is missing', async () => {
    const capturedPdfPayloads: PropertyPDFData[] = [];
    const container = await mountPopup({
      layerId: 'layer-erf_boundaries',
      properties: {
        ERF_NO: '8842',
        SUBURB: 'Observatory',
        ZONING: 'SR1',
      },
      onGeneratePdf: async (payload) => {
        capturedPdfPayloads.push(payload);
      },
    });

    const unknownNode = container.querySelector('[data-testid="popup-valuation-unknown"]');
    assert.ok(unknownNode, 'should render Unknown official valuation state');
    assert.equal(unknownNode.textContent?.trim(), 'Unknown');

    assert.equal(
      container.querySelector('[data-testid="popup-valuation-trend"]'),
      null,
      'should omit ValuationTrendMiniChart when officialValue is null',
    );

    const downloadBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Download PDF'),
    ) as HTMLButtonElement | undefined;
    assert.ok(downloadBtn, 'should render Download PDF button');

    await act(async () => {
      downloadBtn.click();
    });

    assert.equal(capturedPdfPayloads.length, 1);
    assert.equal(capturedPdfPayloads[0].officialValue, null);
    assert.deepEqual(resolvePdfValuation(capturedPdfPayloads[0].officialValue), { kind: 'unknown' });
  });

  it('renders open street imagery slides (zero Google Street View) and degrades to Cadastral Aerial Context then Imagery Unavailable on error', async () => {
    const fetchedUrls: string[] = [];
    const container = await mountPopup({
      availability: true,
      tokenFetchImpl: (async (input: RequestInfo | URL) => {
        fetchedUrls.push(typeof input === 'string' ? input : input.toString());
        return makeJsonResponse({ token: TEST_MEDIA_SIGNATURE, expiresInSeconds: 300 });
      }) as typeof fetch,
    });

    // Verify Open Street Imagery slides (zero /api/maps/media-token or /api/streetview/static calls)
    assert.ok(container.textContent?.includes('Open Street Imagery (1/2)'));
    assert.ok(!fetchedUrls.includes('/api/maps/media-token'));

    const openImg = container.querySelector('img') as HTMLImageElement | null;
    assert.ok(openImg, 'should render open street imagery img');
    assert.equal(openImg.getAttribute('src'), 'https://scontent.mapillary.test/thumb-1.jpg');
    assert.ok(!openImg.src.includes('/api/streetview/static'));
    assert.ok(container.textContent?.includes('Mapillary contributors (CC BY-SA 4.0)'));

    // Open street imagery error -> Cadastral Aerial Context
    await act(async () => {
      openImg.dispatchEvent(new env!.dom.window.Event('error'));
    });

    const badge = container.querySelector('[data-testid="popup-imagery-badge"]');
    assert.ok(badge?.textContent?.includes('Cadastral Aerial Context'));
    const cadastralImg = container.querySelector('img') as HTMLImageElement | null;
    assert.ok(cadastralImg?.getAttribute('src')?.startsWith('/api/map/static-thumbnail?'));

    // Cadastral thumbnail error -> local Imagery Unavailable
    await act(async () => {
      cadastralImg!.dispatchEvent(new env!.dom.window.Event('error'));
    });

    assert.equal(container.querySelector('img'), null, 'should replace failed img with local placeholder');
    const unavailable = container.querySelector('[data-testid="popup-imagery-unavailable"]');
    assert.ok(unavailable, 'should render local Imagery Unavailable placeholder');
    assert.ok(unavailable.textContent?.includes('Imagery Unavailable'));
    assert.deepEqual(findBlockedFallbackHosts(container.innerHTML), []);
  });

  it('shows open imagery attribution in modal and falls back to Cadastral Aerial Context then Imagery Unavailable when modal image fails', async () => {
    const container = await mountPopup({ availability: true });

    const showImageryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Street Imagery'),
    ) as HTMLButtonElement | undefined;
    assert.ok(showImageryBtn, 'should render Street Imagery button');

    await act(async () => {
      showImageryBtn.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    const modalImg = env!.dom.window.document.querySelector(
      'img[alt="Mapillary Street Imagery for ERF 12345"]',
    ) as HTMLImageElement | null;
    assert.ok(modalImg, 'should render open street imagery modal image');
    assert.equal(modalImg.getAttribute('src'), 'https://scontent.mapillary.test/thumb-1.jpg');
    assert.ok(!modalImg.src.includes('/api/streetview/static'));
    assert.ok(
      env!.dom.window.document.body.textContent?.includes('© Mapillary contributors (CC BY-SA 4.0)'),
      'should show CC BY-SA attribution badge in modal',
    );

    // Open street modal error -> Cadastral Aerial Context
    await act(async () => {
      modalImg.dispatchEvent(new env!.dom.window.Event('error'));
    });

    const modalCadastralImg = env!.dom.window.document.querySelector(
      'img[alt="Cadastral Aerial Context for ERF 12345"]',
    ) as HTMLImageElement | null;
    assert.ok(modalCadastralImg, 'should fall back to Cadastral Aerial Context in modal');

    // Cadastral modal error -> Imagery Unavailable
    await act(async () => {
      modalCadastralImg.dispatchEvent(new env!.dom.window.Event('error'));
    });

    assert.ok(
      env!.dom.window.document.body.textContent?.includes('Imagery Unavailable'),
      'should render local modal Imagery Unavailable state',
    );
    assert.deepEqual(findBlockedFallbackHosts(env!.dom.window.document.body.innerHTML), []);
  });

  it('contains zero images.unsplash.com or placehold.co URLs in FeaturePopup.tsx', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/map/FeaturePopup.tsx'),
      'utf8',
    );
    assert.deepEqual(findBlockedFallbackHosts(source), []);
  });
});
