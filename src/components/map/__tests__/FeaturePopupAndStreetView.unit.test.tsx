/**
 * ============================================================
 * FILE: src/components/map/__tests__/FeaturePopupAndStreetView.unit.test.tsx
 * PURPOSE:
 *   Automated unit and component test suite verifying:
 *   1. Live CoCT valuation enrichment in FeaturePopup (success, timeout -> unknown,
 *      rapid parcel switching abort handling, session caching, honest null PDF handoff,
 *      and ValuationTrendMiniChart visibility / illustrative labeling).
 *   2. Street View availability probing, coordinate-matched /api/map/static-thumbnail
 *      fallback ("Cadastral Aerial Context"), local "Imagery Unavailable" fallback,
 *      EPSG:4326 / Null-Island [0,0] coordinate guards, and GoogleStreetView attribution
 *      coordination.
 *   3. Source-hygiene invariants guaranteeing zero Math.random() valuation fabrication,
 *      Unsplash stock photos, or placehold.co swaps remain in FeaturePopup or GoogleStreetView.
 *
 * RESPONSIBILITIES:
 *   - Test pure helpers in parcelImageryAndValuation.ts
 *   - Test FeaturePopupContent React lifecycle in jsdom (async enrichment, aborts, PDF handoff)
 *   - Test GoogleStreetView React lifecycle in jsdom (availability probe, fallback chain, attribution)
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI unit test suite for FeaturePopup.tsx, GoogleStreetView.tsx,
 *   and parcelImageryAndValuation.ts.
 *
 * KEY ELEMENTS:
 *   - FeaturePopupContent, GoogleStreetView
 *   - lookupLivePopupValuation, probeStreetViewAvailability, buildCadastralThumbnailUrl
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, jsdom, react, react-dom/client
 *   - ../FeaturePopup, ../GoogleStreetView, ../parcelImageryAndValuation
 *   - @/utils/pdfGenerator (resolvePdfValuation)
 *
 * DATA FLOW:
 *   Input: synthetic map feature props, mocked live CoCT fetcher & fetchFn
 *   Output: DOM, callback, and pure helper assertions
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Updated localhost assertions for resolved API origins and added
 *     unit tests verifying appendMediaToken and buildCadastralThumbnailUrl on
 *     Firebase Hosting and Node/SSR contexts.
 *   - 2026-12-26: Created to verify live valuation enrichment, abort/timeout handling,
 *     honest PDF export, and Street View -> Cadastral Aerial Context -> Imagery Unavailable chain.
 *   - 2026-12-26: Replaced raw domain substring checks in source-hygiene test with parsed URL
 *     hostname validation and word-boundary checks to satisfy CodeQL js/incomplete-url-substring-sanitization.
 *
 * AI AGENT NOTES:
 *   - Keep all tests network-free and deterministic via injected fetchLiveRecord / fetchFn.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { FeaturePopupContent } from '../FeaturePopup';
import { GoogleStreetView } from '../GoogleStreetView';
import {
  buildCadastralThumbnailUrl,
  clearPopupValuationCache,
  clearStreetViewAvailabilityCache,
  extractVerifiedValuation,
  hasValidParcelCoordinates,
  lookupLivePopupValuation,
  probeStreetViewAvailability,
} from '../parcelImageryAndValuation';
import { resolvePdfValuation, type PropertyPDFData } from '@/utils/pdfGenerator';
import { appendMediaToken, clearMapsMediaTokenCache } from '@/utils/mapsMediaAuth';

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(url = 'http://localhost/app/map'): DomEnv {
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
    MouseEvent: g.MouseEvent,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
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
      g.MouseEvent = prev.MouseEvent;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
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

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

describe('parcelImageryAndValuation helpers', () => {
  afterEach(() => {
    clearPopupValuationCache();
    clearStreetViewAvailabilityCache();
  });

  it('validates EPSG:4326 bounds and rejects Null-Island [0,0] before building thumbnail URLs', async () => {
    assert.equal(hasValidParcelCoordinates(18.4241, -33.9249), true);
    assert.equal(hasValidParcelCoordinates(0, 0), false);
    assert.equal(hasValidParcelCoordinates(0.00001, -0.00001), false);
    assert.equal(hasValidParcelCoordinates(181, -33.9), false);
    assert.equal(hasValidParcelCoordinates(18.4, -95), false);
    assert.equal(hasValidParcelCoordinates(Number.NaN, -33.9), false);

    assert.equal(buildCadastralThumbnailUrl(0, 0, { label: 'ERF 1' }), null);
    assert.equal(buildCadastralThumbnailUrl(200, -33.9), null);

    const validUrl = buildCadastralThumbnailUrl(18.472, -34.058, {
      width: 600,
      height: 400,
      label: 'ERF 1029',
    });
    assert.ok(validUrl);
    assert.ok(validUrl.startsWith('/api/map/static-thumbnail?'));
    assert.ok(validUrl.includes('width=600'));
    assert.ok(validUrl.includes('height=400'));
    assert.ok(validUrl.includes('label=ERF+1029'));

    let fetchCalls = 0;
    const probeInvalid = await probeStreetViewAvailability(0, 0, {
      fetchFn: (async () => {
        fetchCalls += 1;
        return makeJsonResponse({ available: true });
      }) as typeof fetch,
    });
    assert.equal(probeInvalid.status, 'invalid-coords');
    assert.equal(fetchCalls, 0, 'must not issue network request for Null Island');
  });

  it('resolves appendMediaToken and buildCadastralThumbnailUrl for Firebase Hosting while preserving absolute URLs and SSR fallback', () => {
    // Non-browser / SSR fallback (typeof window === 'undefined')
    assert.equal(
      appendMediaToken('/api/streetview/static?lat=-33.9&lng=18.4', 'signed-ssr-sig'),
      '/api/streetview/static?lat=-33.9&lng=18.4&mediaToken=signed-ssr-sig',
    );
    assert.equal(
      appendMediaToken('https://cdn.example.com/pano?v=1', 'signed-ssr-sig'),
      'https://cdn.example.com/pano?v=1&mediaToken=signed-ssr-sig',
    );

    const firebaseEnv = setupDom('https://capewise-fd-dev.web.app/app/map');
    try {
      assert.equal(
        appendMediaToken('/api/streetview/static?lat=-33.9&lng=18.4', 'signed-prod-sig'),
        'https://capewise-fd-dev-api.azurewebsites.net/api/streetview/static?lat=-33.9&lng=18.4&mediaToken=signed-prod-sig',
      );
      assert.equal(
        appendMediaToken('/api/streetview/static?lat=-33.9&lng=18.4', null),
        'https://capewise-fd-dev-api.azurewebsites.net/api/streetview/static?lat=-33.9&lng=18.4',
      );
      assert.equal(
        appendMediaToken('https://cdn.example.com/pano?v=1', 'signed-prod-sig'),
        'https://cdn.example.com/pano?v=1&mediaToken=signed-prod-sig',
      );

      const firebaseThumbUrl = buildCadastralThumbnailUrl(18.472, -34.058, {
        width: 600,
        height: 400,
        label: 'ERF 1029',
      });
      assert.ok(firebaseThumbUrl);
      assert.ok(
        firebaseThumbUrl.startsWith(
          'https://capewise-fd-dev-api.azurewebsites.net/api/map/static-thumbnail?',
        ),
        `expected Azure API origin for Firebase Hosting thumbnail, got ${firebaseThumbUrl}`,
      );
    } finally {
      firebaseEnv.cleanup();
    }
  });

  it('extracts verified numeric valuations and rejects invalid/demo payloads', async () => {
    assert.equal(extractVerifiedValuation({ OFFICIAL_VALUE: 2450000 }), 2450000);
    assert.equal(extractVerifiedValuation({ official_value: '1850000' }), 1850000);
    assert.equal(extractVerifiedValuation({ OFFICIAL_VALUE: 0 }), null);
    assert.equal(extractVerifiedValuation({ OFFICIAL_VALUE: -500 }), null);
    assert.equal(extractVerifiedValuation({ OFFICIAL_VALUE: 'N/A' }), null);
    assert.equal(extractVerifiedValuation({}), null);

    // Demo record from live fetcher must be rejected as non-authoritative
    const demoResult = await lookupLivePopupValuation({
      parcelId: '9001',
      erfNo: '9001',
      suburb: 'Retreat',
      fetchLiveRecord: async () => ({
        status: 'demo',
        marketValuation: 1450000,
        properties: { OFFICIAL_VALUE: 1450000 },
        provenance: { verificationStatus: 'demo-unverified' },
      }),
    });
    assert.equal(demoResult.status, 'unknown');
    assert.equal(demoResult.value, null);
  });

  it('caches verified live valuation responses per session and fails closed on timeout', async () => {
    let calls = 0;
    const mockLiveFetcher = async (_id: string, opts?: { allowFallback?: boolean; signal?: AbortSignal }) => {
      calls += 1;
      assert.equal(opts?.allowFallback, false, 'live lookup must disable synthetic fallback');
      return {
        status: 'live',
        properties: { OFFICIAL_VALUE: 3150000 },
        provenance: { verificationStatus: 'verified-source-record' },
      };
    };

    const first = await lookupLivePopupValuation({
      parcelId: '5010',
      erfNo: '5010',
      suburb: 'Claremont',
      fetchLiveRecord: mockLiveFetcher,
    });
    const second = await lookupLivePopupValuation({
      parcelId: '5010',
      erfNo: '5010',
      suburb: 'Claremont',
      fetchLiveRecord: mockLiveFetcher,
    });

    assert.deepEqual(first, { status: 'official', value: 3150000, source: 'live-coct' });
    assert.deepEqual(second, { status: 'official', value: 3150000, source: 'live-coct' });
    assert.equal(calls, 1, 'second lookup should be served from session cache');

    // Timeout test -> fails closed to unknown
    const timedOut = await lookupLivePopupValuation({
      parcelId: '5011',
      erfNo: '5011',
      suburb: 'Woodstock',
      timeoutMs: 25,
      fetchLiveRecord: async (_id, opts) =>
        new Promise((resolve, reject) => {
          opts?.signal?.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
          setTimeout(() => resolve({ status: 'live', properties: { OFFICIAL_VALUE: 9999999 } }), 200);
        }),
    });
    assert.equal(timedOut.status, 'unknown');
    assert.equal(timedOut.value, null);
  });
});

describe('FeaturePopupContent live valuation enrichment & imagery fallback', () => {
  let env: DomEnv | null = null;
  let unmountRoot: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (unmountRoot) {
      await unmountRoot();
      unmountRoot = null;
    }
    if (env) {
      env.cleanup();
      env = null;
    }
    clearPopupValuationCache();
    clearStreetViewAvailabilityCache();
    clearMapsMediaTokenCache();
  });

  async function mountPopup(props: React.ComponentProps<typeof FeaturePopupContent>) {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const renderWith = async (nextProps: React.ComponentProps<typeof FeaturePopupContent>) => {
      await act(async () => {
        root.render(<FeaturePopupContent {...nextProps} />);
      });
    };

    await renderWith(props);
    return { container: env.container, rerender: renderWith };
  }

  it('enriches missing tile valuation from live CoCT record, displays Official Roll badge, and passes verified value to PDF', async () => {
    const pdfPayloads: PropertyPDFData[] = [];

    const { container } = await mountPopup({
      popupInfo: {
        lngLat: [18.472, -34.058],
        layerId: 'layer-erf-boundaries',
        feature: {
          id: 1029,
          properties: {
            OBJECTID: 1029,
            ERF_NO: '1029',
            SUBURB: 'Retreat',
            ZONING: 'SR1',
          },
        },
      },
      onClose: () => {},
      onBookmark: () => {},
      onVerify: () => {},
      fetchLiveRecord: async () => ({
        status: 'live',
        properties: { OFFICIAL_VALUE: 2450000 },
        provenance: { verificationStatus: 'verified-source-record' },
      }),
      fetchFn: (async () => makeJsonResponse({ available: false })) as typeof fetch,
      onGeneratePdf: async (payload) => {
        pdfPayloads.push(payload);
      },
    });

    await flushMicrotasks();

    const valuationBox = container.querySelector('[data-testid="popup-official-valuation"]');
    assert.ok(valuationBox);
    assert.ok(valuationBox.textContent?.includes('R 2.45M'), `expected formatted ZAR, got: ${valuationBox.textContent}`);
    assert.ok(
      container.querySelector('[data-testid="popup-valuation-source-badge"]')?.textContent?.includes('Official Roll'),
      'expected Official Roll badge',
    );
    const trendBox = container.querySelector('[data-testid="popup-valuation-trend"]');
    assert.ok(trendBox, 'trend chart should render when verified official valuation exists');
    assert.ok(trendBox.textContent?.toLowerCase().includes('illustrative'));

    // Click Download PDF and verify verified officialValue is passed
    const downloadBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Download PDF'),
    );
    assert.ok(downloadBtn);
    await act(async () => {
      downloadBtn.click();
    });
    assert.equal(pdfPayloads.length, 1);
    assert.equal(pdfPayloads[0].officialValue, 2450000);
    assert.deepEqual(resolvePdfValuation(pdfPayloads[0].officialValue), {
      kind: 'official',
      value: 2450000,
    });
  });

  it('falls back to Unknown, hides ValuationTrendMiniChart, and passes null to PDF on timeout or empty live lookup', async () => {
    const pdfPayloads: PropertyPDFData[] = [];

    const { container } = await mountPopup({
      popupInfo: {
        lngLat: [18.4241, -33.9249],
        layerId: 'layer-erf-boundaries',
        feature: {
          id: 7777,
          properties: {
            OBJECTID: 7777,
            ERF_NO: '7777',
            SUBURB: 'Woodstock',
            ZONING: 'MU2',
          },
        },
      },
      onClose: () => {},
      onBookmark: () => {},
      onVerify: () => {},
      valuationTimeoutMs: 20,
      fetchLiveRecord: async (_id, opts) =>
        new Promise((_resolve, reject) => {
          opts?.signal?.addEventListener('abort', () => reject(new Error('timeout')), { once: true });
        }),
      fetchFn: (async () => makeJsonResponse({ available: false })) as typeof fetch,
      onGeneratePdf: async (payload) => {
        pdfPayloads.push(payload);
      },
    });

    // Click Download PDF immediately while lookup is still pending -> must pass null (not block or fabricate)
    const downloadBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Download PDF'),
    );
    assert.ok(downloadBtn);
    await act(async () => {
      downloadBtn.click();
    });
    assert.equal(pdfPayloads[0]?.officialValue, null);
    assert.deepEqual(resolvePdfValuation(pdfPayloads[0]?.officialValue), { kind: 'unknown' });

    // Wait for bounded timeout to settle -> Unknown state, trend chart hidden
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 45));
    });
    assert.ok(
      container.querySelector('[data-testid="popup-valuation-unknown"]')?.textContent?.includes('Unknown'),
      'expected explicit Unknown valuation state after timeout',
    );
    assert.equal(
      container.querySelector('[data-testid="popup-valuation-trend"]'),
      null,
      'ValuationTrendMiniChart must be hidden when no verified official valuation exists',
    );
  });

  it('cancels in-flight enrichment requests when rapidly switching parcels and never shows stale data', async () => {
    const signals: Array<{ id: string; signal?: AbortSignal }> = [];
    let resolveParcelA: ((value: unknown) => void) | null = null;

    const mockFetchLive = async (id: string, opts?: { allowFallback?: boolean; signal?: AbortSignal }) => {
      signals.push({ id, signal: opts?.signal });
      if (id === '1111') {
        return new Promise((resolve) => {
          resolveParcelA = resolve;
        });
      }
      return {
        status: 'live',
        properties: { OFFICIAL_VALUE: 4800000 },
        provenance: { verificationStatus: 'verified-source-record' },
      };
    };

    const baseHandlers = {
      onClose: () => {},
      onBookmark: () => {},
      onVerify: () => {},
      fetchLiveRecord: mockFetchLive,
      fetchFn: (async () => makeJsonResponse({ available: false })) as typeof fetch,
    };

    const { container, rerender } = await mountPopup({
      ...baseHandlers,
      popupInfo: {
        lngLat: [18.42, -33.92],
        layerId: 'layer-erf',
        feature: { id: 1111, properties: { OBJECTID: 1111, ERF_NO: '1111', SUBURB: 'Sea Point' } },
      },
    });

    assert.equal(signals.length, 1);
    assert.equal(signals[0].id, '1111');
    assert.equal(signals[0].signal?.aborted, false);

    // Rapidly switch to Parcel B before Parcel A resolves
    await rerender({
      ...baseHandlers,
      popupInfo: {
        lngLat: [18.46, -33.96],
        layerId: 'layer-erf',
        feature: { id: 2222, properties: { OBJECTID: 2222, ERF_NO: '2222', SUBURB: 'Rondebosch' } },
      },
    });

    assert.equal(signals[0].signal?.aborted, true, 'Parcel A request must be aborted on switch');
    await flushMicrotasks();

    // Now resolve stale Parcel A with a completely different valuation
    await act(async () => {
      resolveParcelA?.({
        status: 'live',
        properties: { OFFICIAL_VALUE: 9990000 },
        provenance: { verificationStatus: 'verified-source-record' },
      });
    });
    await flushMicrotasks();

    const valuationText = container.querySelector('[data-testid="popup-official-valuation"]')?.textContent ?? '';
    assert.ok(valuationText.includes('R 4.80M'), `expected Parcel B valuation R 4.80M, got: ${valuationText}`);
    assert.ok(!valuationText.includes('R 9.99M'), 'stale Parcel A valuation must never appear on Parcel B');
  });

  it('probes Street View availability, falls back to Cadastral Aerial Context thumbnail, and then Imagery Unavailable on error', async () => {
    const probedUrls: string[] = [];
    const { container } = await mountPopup({
      popupInfo: {
        lngLat: [18.472, -34.058],
        layerId: 'layer-erf',
        feature: {
          id: 3030,
          properties: { OBJECTID: 3030, ERF_NO: '3030', SUBURB: 'Retreat', OFFICIAL_VALUE: 1500000 },
        },
      },
      onClose: () => {},
      onBookmark: () => {},
      onVerify: () => {},
      fetchFn: (async (url: string | URL | Request) => {
        probedUrls.push(String(url));
        return makeJsonResponse({ available: false });
      }) as typeof fetch,
    });

    await flushMicrotasks();

    assert.equal(probedUrls.length, 1);
    assert.ok(probedUrls[0].includes('/api/property/streetview-availability?lat=-34.058&lng=18.472'));

    const badge = container.querySelector('[data-testid="popup-imagery-badge"]');
    assert.ok(badge?.textContent?.includes('Cadastral Aerial Context'));
    assert.ok(!badge?.textContent?.includes('Street View'));

    const img = container.querySelector('img') as HTMLImageElement | null;
    assert.ok(img);
    assert.ok(
      img.getAttribute('src')?.startsWith('http://localhost/api/map/static-thumbnail?'),
      `expected resolved localhost cadastral thumbnail URL, got ${img.getAttribute('src')}`,
    );

    // Simulate cadastral thumbnail failure -> local Imagery Unavailable state
    await act(async () => {
      img.dispatchEvent(new env!.dom.window.Event('error'));
    });

    assert.ok(
      container.querySelector('[data-testid="popup-imagery-unavailable"]')?.textContent?.includes('Imagery Unavailable'),
      'expected local Imagery Unavailable fallback after thumbnail error',
    );
    assert.equal(container.querySelector('img'), null);
  });
});

describe('GoogleStreetView fallback chain & attribution coordination', () => {
  let env: DomEnv | null = null;
  let unmountRoot: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (unmountRoot) {
      await unmountRoot();
      unmountRoot = null;
    }
    if (env) {
      env.cleanup();
      env = null;
    }
    clearStreetViewAvailabilityCache();
    clearMapsMediaTokenCache();
  });

  async function mountStreetView(props: React.ComponentProps<typeof GoogleStreetView>) {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };
    await act(async () => {
      root.render(<GoogleStreetView {...props} />);
    });
    return env.container;
  }

  it('shows Street View attribution ONLY after genuine Street View image loads, and falls back to Cadastral Aerial Context on error', async () => {
    const attributionEvents: boolean[] = [];
    const prevFetch = globalThis.fetch;
    const tokenRequests: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      tokenRequests.push(url);
      return makeJsonResponse({ token: 'signed-sv-token-1', expiresInSeconds: 300 });
    }) as typeof fetch;

    try {
      const container = await mountStreetView({
        location: { lat: -33.9249, lng: 18.4241 },
        label: 'ERF 4040',
        onStreetViewLoadedChange: (loaded) => attributionEvents.push(loaded),
        fetchFn: (async () => makeJsonResponse({ available: true })) as typeof fetch,
      });

      await flushMicrotasks();

      const svImg = container.querySelector('img') as HTMLImageElement | null;
      assert.ok(svImg);
      assert.equal(tokenRequests.length, 1);
      assert.equal(tokenRequests[0], '/api/maps/media-token');
      assert.equal(
        svImg.getAttribute('src'),
        'http://localhost/api/streetview/static?lat=-33.9249&lng=18.4241&size=600x400&mediaToken=signed-sv-token-1',
      );
      assert.equal(
        attributionEvents[attributionEvents.length - 1],
        false,
        'attribution must remain false until Street View image actually loads',
      );

      // Fire load -> attribution becomes true and Street View badge appears
      await act(async () => {
        svImg.dispatchEvent(new env!.dom.window.Event('load'));
      });
      assert.equal(attributionEvents[attributionEvents.length - 1], true);
      assert.ok(container.textContent?.includes('Street View'));

      // Fire error -> attribution resets to false and transitions to Cadastral Aerial Context
      await act(async () => {
        svImg.dispatchEvent(new env!.dom.window.Event('error'));
      });
      assert.equal(attributionEvents[attributionEvents.length - 1], false);
      assert.ok(container.querySelector('[data-testid="imagery-cadastral"]'));
      assert.ok(container.textContent?.includes('Cadastral Aerial Context'));
      assert.ok(!container.textContent?.includes('Street View'));

      // Fire error on cadastral thumbnail -> local Imagery Unavailable
      const thumbImg = container.querySelector('img') as HTMLImageElement | null;
      assert.ok(
        thumbImg?.getAttribute('src')?.startsWith('http://localhost/api/map/static-thumbnail?'),
        `expected resolved localhost cadastral thumbnail URL, got ${thumbImg?.getAttribute('src')}`,
      );
      await act(async () => {
        thumbImg!.dispatchEvent(new env!.dom.window.Event('error'));
      });
      assert.ok(container.querySelector('[data-testid="imagery-unavailable"]'));
      assert.ok(container.textContent?.includes('Imagery Unavailable'));
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  it('rejects Null-Island [0,0] coordinates without issuing any network requests', async () => {
    let fetchCalls = 0;
    const container = await mountStreetView({
      location: { lat: 0, lng: 0 },
      fetchFn: (async () => {
        fetchCalls += 1;
        return makeJsonResponse({ available: true });
      }) as typeof fetch,
    });

    await flushMicrotasks();
    assert.equal(fetchCalls, 0);
    assert.ok(container.querySelector('[data-testid="imagery-unavailable"]'));
    assert.ok(container.textContent?.includes('Imagery Unavailable'));
  });
});

describe('Source hygiene: zero valuation fabrication or stock photo fallbacks', () => {
  it('contains no Math.random(), unsplash.com, or placehold.co in FeaturePopup.tsx or GoogleStreetView.tsx', () => {
    const mapDir = path.resolve(process.cwd(), 'src/components/map');
    const featurePopupSrc = fs.readFileSync(path.join(mapDir, 'FeaturePopup.tsx'), 'utf8');
    const streetViewSrc = fs.readFileSync(path.join(mapDir, 'GoogleStreetView.tsx'), 'utf8');

    for (const [name, src] of [
      ['FeaturePopup.tsx', featurePopupSrc],
      ['GoogleStreetView.tsx', streetViewSrc],
    ] as const) {
      const codeWithoutBlockComments = src.replace(/\/\*[\s\S]*?\*\//g, '');
      assert.equal(codeWithoutBlockComments.includes('Math.random'), false, `${name} must not contain Math.random`);

      const forbiddenHosts = ['unsplash.com', 'placehold.co'];
      const embeddedUrls = src.match(/https?:\/\/[^\s'"`<>)]+/g) ?? [];
      for (const rawUrl of embeddedUrls) {
        const hostname = new URL(rawUrl).hostname.toLowerCase();
        const matchesForbiddenHost = forbiddenHosts.some(
          (host) => hostname === host || hostname.endsWith(`.${host}`),
        );
        assert.equal(
          matchesForbiddenHost,
          false,
          `${name} must not reference forbidden stock/placeholder host (${hostname})`,
        );
      }
      assert.equal(
        /\bunsplash\b/i.test(codeWithoutBlockComments),
        false,
        `${name} must not reference Unsplash stock imagery`,
      );
      assert.equal(
        /\bplacehold\b/i.test(codeWithoutBlockComments),
        false,
        `${name} must not reference placehold fallback imagery`,
      );
    }
  });
});
