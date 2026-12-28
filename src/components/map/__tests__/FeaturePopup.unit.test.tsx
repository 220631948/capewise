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
          fetchFn={(async () => makeJsonResponse({ available: availability })) as typeof fetch}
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

  it('renders 4 Street View POV slides and degrades to Cadastral Aerial Context then Imagery Unavailable on error', async () => {
    const fetchedUrls: string[] = [];
    const container = await mountPopup({
      availability: true,
      tokenFetchImpl: (async (input: RequestInfo | URL) => {
        fetchedUrls.push(typeof input === 'string' ? input : input.toString());
        return makeJsonResponse({ token: TEST_MEDIA_SIGNATURE, expiresInSeconds: 300 });
      }) as typeof fetch,
    });

    // Verify 4 POV slides (no 5th Unsplash stock photo slide)
    assert.ok(container.textContent?.includes('Property Media & Photos (1/4)'));
    assert.ok(fetchedUrls.includes('/api/maps/media-token'));

    const svImg = container.querySelector('img') as HTMLImageElement | null;
    assert.ok(svImg, 'should render Street View img');
    assert.ok(
      svImg.src.includes('/api/streetview/static?') &&
        svImg.src.includes(`mediaToken=${TEST_MEDIA_SIGNATURE}`),
      `expected signed carousel Street View URL, got ${svImg.src}`,
    );

    // Street View error -> Cadastral Aerial Context
    await act(async () => {
      svImg.dispatchEvent(new env!.dom.window.Event('error'));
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

  it('hides Orientation HUD badge and falls back to Cadastral Aerial Context then Imagery Unavailable when modal image fails', async () => {
    const container = await mountPopup({ availability: true });

    const showStreetViewBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Show Street View'),
    ) as HTMLButtonElement | undefined;
    assert.ok(showStreetViewBtn, 'should render Show Street View button');

    await act(async () => {
      showStreetViewBtn.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    const modalImg = env!.dom.window.document.querySelector(
      'img[alt="Street View for ERF 12345"]',
    ) as HTMLImageElement | null;
    assert.ok(modalImg, 'should render Street View modal image');
    assert.ok(
      modalImg.src.includes('size=1024x768') &&
        modalImg.src.includes(`mediaToken=${TEST_MEDIA_SIGNATURE}`),
      `expected signed modal Street View URL, got ${modalImg.src}`,
    );
    assert.ok(
      env!.dom.window.document.body.textContent?.includes('POV: 0° N | Pitch: 0°'),
      'should show orientation HUD badge before error',
    );

    // Street View modal error -> Cadastral Aerial Context (orientation HUD hidden)
    await act(async () => {
      modalImg.dispatchEvent(new env!.dom.window.Event('error'));
    });

    assert.equal(
      env!.dom.window.document.body.textContent?.includes('POV: 0° N | Pitch: 0°'),
      false,
      'should hide orientation HUD badge after Street View error',
    );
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

  it('shows a destructive toast and resets busy state when PDF export rejects', async () => {
    const { useToast } = await import('@/components/ui/useToast');
    let latestToasts: Array<{ title?: React.ReactNode; variant?: string }> = [];
    let dismissAll: (() => void) | null = null;
    const ToastObserver: React.FC = () => {
      const { toasts, dismiss } = useToast();
      latestToasts = toasts as Array<{ title?: React.ReactNode; variant?: string }>;
      dismissAll = () => dismiss();
      return null;
    };

    clearPopupValuationCache();
    clearStreetViewAvailabilityCache();
    clearMapsMediaTokenCache();
    env = setupDom();
    globalThis.fetch = (async () =>
      makeJsonResponse({ token: TEST_MEDIA_SIGNATURE, expiresInSeconds: 300 })) as typeof fetch;

    const [{ createRoot }, { FeaturePopupContent }] = await Promise.all([
      import('react-dom/client'),
      import('../FeaturePopup'),
    ]);
    const root = createRoot(env.container);
    unmountRoot = async () => {
      dismissAll?.();
      await act(async () => {
        root.unmount();
      });
    };

    const originalConsoleError = console.error;
    console.error = () => {};
    try {
      await act(async () => {
        root.render(
          <>
            <ToastObserver />
            <FeaturePopupContent
              popupInfo={{
                lngLat: [18.4241, -33.9249],
                layerId: 'layer-erf_boundaries',
                feature: {
                  properties: { ERF_NO: '12345', SUBURB: 'Gardens', ZONING: 'SR1' },
                },
              }}
              onClose={() => {}}
              onBookmark={() => {}}
              onVerify={() => {}}
              onGeneratePdf={async () => {
                throw new Error('Simulated PDF failure');
              }}
              fetchFn={(async () => makeJsonResponse({ available: false })) as typeof fetch}
              fetchLiveRecord={(async () => null) as Parameters<typeof FeaturePopupContent>[0]['fetchLiveRecord']}
            />
          </>,
        );
      });
      dismissAll?.();

      const downloadBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Download PDF'),
      ) as HTMLButtonElement | undefined;
      assert.ok(downloadBtn, 'should render Download PDF button');

      await act(async () => {
        downloadBtn.click();
      });

      assert.equal(downloadBtn.disabled, false, 'Download PDF button must re-enable after failure');
      assert.ok(
        latestToasts.some(
          (t) => t.variant === 'destructive' && String(t.title ?? '').includes('PDF export failed'),
        ),
        `expected destructive PDF export failed toast, got ${JSON.stringify(latestToasts)}`,
      );
    } finally {
      console.error = originalConsoleError;
    }
  });

  it('blocks PDF export and shows a destructive toast when coordinates are invalid [0, 0]', async () => {
    const { useToast } = await import('@/components/ui/useToast');
    let latestToasts: Array<{ title?: React.ReactNode; variant?: string }> = [];
    let dismissAll: (() => void) | null = null;
    const ToastObserver: React.FC = () => {
      const { toasts, dismiss } = useToast();
      latestToasts = toasts as Array<{ title?: React.ReactNode; variant?: string }>;
      dismissAll = () => dismiss();
      return null;
    };

    clearPopupValuationCache();
    clearStreetViewAvailabilityCache();
    clearMapsMediaTokenCache();
    env = setupDom();
    globalThis.fetch = (async () =>
      makeJsonResponse({ token: TEST_MEDIA_SIGNATURE, expiresInSeconds: 300 })) as typeof fetch;

    const [{ createRoot }, { FeaturePopupContent }] = await Promise.all([
      import('react-dom/client'),
      import('../FeaturePopup'),
    ]);
    const root = createRoot(env.container);
    unmountRoot = async () => {
      dismissAll?.();
      await act(async () => {
        root.unmount();
      });
    };

    let pdfCalls = 0;
    await act(async () => {
      root.render(
        <>
          <ToastObserver />
          <FeaturePopupContent
            popupInfo={{
              lngLat: [0, 0],
              layerId: 'layer-erf_boundaries',
              feature: {
                properties: { ERF_NO: '12345', SUBURB: 'Gardens', ZONING: 'SR1' },
              },
            }}
            onClose={() => {}}
            onBookmark={() => {}}
            onVerify={() => {}}
            onGeneratePdf={async () => {
              pdfCalls += 1;
            }}
            fetchFn={(async () => makeJsonResponse({ available: false })) as typeof fetch}
            fetchLiveRecord={(async () => null) as Parameters<typeof FeaturePopupContent>[0]['fetchLiveRecord']}
          />
        </>,
      );
    });
    dismissAll?.();

    const downloadBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Download PDF'),
    ) as HTMLButtonElement | undefined;
    assert.ok(downloadBtn, 'should render Download PDF button');

    await act(async () => {
      downloadBtn.click();
    });

    assert.equal(pdfCalls, 0, 'must not call onGeneratePdf when coordinates are invalid');
    assert.ok(
      latestToasts.some(
        (t) =>
          t.variant === 'destructive' &&
          String(t.title ?? '').includes('Missing verified parcel coordinates'),
      ),
      `expected destructive missing coordinates toast, got ${JSON.stringify(latestToasts)}`,
    );
  });

  it('contains zero images.unsplash.com or placehold.co URLs in FeaturePopup.tsx', () => {
    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/map/FeaturePopup.tsx'),
      'utf8',
    );
    assert.deepEqual(findBlockedFallbackHosts(source), []);
  });
});
