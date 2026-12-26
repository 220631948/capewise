/**
 * ============================================================
 * FILE: src/components/map/__tests__/FeaturePopup.unit.test.tsx
 * PURPOSE:
 *   Unit and regression tests for FeaturePopup null-safe municipal valuation
 *   handling, PDF dossier handoff integrity, and honest Street View fallback
 *   behavior.
 *
 * RESPONSIBILITIES:
 *   - Verify parseOfficialValuation rejects missing, zero, negative, NaN, and boolean inputs
 *   - Verify erf/boundaries features without valuation render Unknown and omit ValuationTrendMiniChart
 *   - Verify PDF download passes officialValue: null when valuation is missing (matching resolvePdfValuation unknown state)
 *   - Verify verified OFFICIAL_VALUE renders formatted ZAR value, illustrative projection label, and passes numeric value to PDF
 *   - Verify Street View carousel error hides Street View POV badge and renders local Street View Unavailable state
 *   - Verify FeaturePopup.tsx contains zero images.unsplash.com or placehold.co URLs
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/components/map/FeaturePopup.tsx.
 *
 * KEY ELEMENTS:
 *   - FeaturePopupContent, parseOfficialValuation, buildFeaturePopupPdfPayload
 *   - resolvePdfValuation from @/utils/pdfGenerator
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, jsdom, react, react-dom/client
 *   - @/components/map/FeaturePopup, @/utils/pdfGenerator
 *
 * DATA FLOW:
 *   Input: synthetic parcel feature properties + DOM events
 *   Output: DOM, payload, and source-hygiene assertions
 *
 * CHANGE NOTES:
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
    createObjectURL: URL.createObjectURL,
    revokeObjectURL: URL.revokeObjectURL,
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

  let blobCounter = 0;
  URL.createObjectURL = () => `blob:feature-popup-test-${++blobCounter}`;
  URL.revokeObjectURL = () => {};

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
      URL.createObjectURL = prev.createObjectURL;
      URL.revokeObjectURL = prev.revokeObjectURL;
      dom.window.close();
    },
  };
}

describe('FeaturePopup null-safe valuations and Street View fallbacks', () => {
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

  async function mountPopup(options: {
    layerId?: string;
    properties?: Record<string, unknown>;
    lngLat?: [number, number];
    generatePdfReport?: (data: PropertyPDFData) => Promise<void>;
    fetchImpl?: typeof fetch;
  } = {}) {
    clearMapsMediaTokenCache();
    env = setupDom();
    globalThis.fetch =
      options.fetchImpl ??
      ((async () =>
        new Response(
          JSON.stringify({ token: TEST_MEDIA_SIGNATURE, expiresInSeconds: 300 }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        )) as typeof fetch);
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
          onBookmark={() => {}}
          onVerify={() => {}}
          generatePdfReport={options.generatePdfReport}
        />,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });

    return env.container;
  }

  it('parseOfficialValuation accepts only finite positive numbers across supported keys', async () => {
    env = setupDom();
    const { parseOfficialValuation } = await import('../FeaturePopup');
    assert.equal(parseOfficialValuation({}), null);
    assert.equal(parseOfficialValuation(null), null);
    assert.equal(parseOfficialValuation({ OFFICIAL_VALUE: 0 }), null);
    assert.equal(parseOfficialValuation({ OFFICIAL_VALUE: -500000 }), null);
    assert.equal(parseOfficialValuation({ OFFICIAL_VALUE: Number.NaN }), null);
    assert.equal(parseOfficialValuation({ OFFICIAL_VALUE: Number.POSITIVE_INFINITY }), null);
    assert.equal(parseOfficialValuation({ OFFICIAL_VALUE: true }), null);
    assert.equal(parseOfficialValuation({ OFFICIAL_VALUE: '   ' }), null);
    assert.equal(parseOfficialValuation({ OFFICIAL_VALUE: 'invalid' }), null);

    assert.equal(parseOfficialValuation({ OFFICIAL_VALUE: 2750000 }), 2750000);
    assert.equal(parseOfficialValuation({ official_value: '1850000' }), 1850000);
    assert.equal(parseOfficialValuation({ valuation: 950000 }), 950000);
    assert.equal(parseOfficialValuation({ OFC_VAL: '4200000' }), 4200000);
  });

  it('isValidStreetViewCoordinates rejects Null-Island and out-of-range values', async () => {
    env = setupDom();
    const { isValidStreetViewCoordinates } = await import('../FeaturePopup');
    assert.equal(isValidStreetViewCoordinates(0, 0), false);
    assert.equal(isValidStreetViewCoordinates(95, 18.4), false);
    assert.equal(isValidStreetViewCoordinates(-33.9, 185), false);
    assert.equal(isValidStreetViewCoordinates(Number.NaN, 18.4), false);
    assert.equal(isValidStreetViewCoordinates(-33.9249, 18.4241), true);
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
      generatePdfReport: async (payload) => {
        capturedPdfPayloads.push(payload);
      },
    });

    const valuationNode = container.querySelector('[data-testid="feature-popup-official-valuation"]');
    assert.ok(valuationNode, 'should render official valuation tile');
    assert.equal(valuationNode.textContent?.trim(), 'Unknown');

    assert.equal(
      container.querySelector('[data-testid="feature-popup-valuation-trend"]'),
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

  it('renders formatted municipal valuation, illustrative projection label, and passes verified value to PDF', async () => {
    const capturedPdfPayloads: PropertyPDFData[] = [];
    const container = await mountPopup({
      layerId: 'layer-erf_boundaries',
      properties: {
        ERF_NO: '101',
        SUBURB: 'Claremont',
        ZONING: 'SR1',
        OFFICIAL_VALUE: 3500000,
      },
      generatePdfReport: async (payload) => {
        capturedPdfPayloads.push(payload);
      },
    });

    const valuationNode = container.querySelector('[data-testid="feature-popup-official-valuation"]');
    assert.ok(valuationNode);
    assert.equal(valuationNode.textContent?.trim(), 'R 3.50M');

    const trendSection = container.querySelector('[data-testid="feature-popup-valuation-trend"]');
    assert.ok(trendSection, 'should render illustrative projection chart when officialValue exists');
    assert.ok(
      trendSection.textContent?.includes('Illustrative'),
      'should clearly label derived trajectory as illustrative',
    );

    const downloadBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Download PDF'),
    ) as HTMLButtonElement | undefined;
    assert.ok(downloadBtn);

    await act(async () => {
      downloadBtn.click();
    });

    assert.equal(capturedPdfPayloads.length, 1);
    assert.equal(capturedPdfPayloads[0].officialValue, 3500000);
    assert.deepEqual(resolvePdfValuation(capturedPdfPayloads[0].officialValue), {
      kind: 'official',
      value: 3500000,
    });
  });

  it('renders local Street View Unavailable state and hides Street View badge when carousel image fails to load', async () => {
    const fetchedUrls: string[] = [];
    const container = await mountPopup({
      fetchImpl: (async (input: RequestInfo | URL) => {
        fetchedUrls.push(typeof input === 'string' ? input : input.toString());
        return new Response(
          JSON.stringify({ token: TEST_MEDIA_SIGNATURE, expiresInSeconds: 300 }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      }) as typeof fetch,
    });

    // Verify 4 POV slides (no 5th Unsplash stock photo slide)
    assert.ok(container.textContent?.includes('Property Media & Photos (1/4)'));
    assert.ok(
      container.querySelector('[data-testid="feature-popup-streetview-badge"]'),
      'should show Street View POV badge before error',
    );
    assert.ok(fetchedUrls.includes('/api/maps/media-token'));

    const img = container.querySelector('img') as HTMLImageElement | null;
    assert.ok(img, 'should render Street View img');
    assert.ok(
      img.src.includes(`/api/streetview/static?`) &&
        img.src.includes(`mediaToken=${TEST_MEDIA_SIGNATURE}`),
      `expected signed carousel Street View URL, got ${img.src}`,
    );

    await act(async () => {
      img.dispatchEvent(new env!.dom.window.Event('error'));
    });

    assert.equal(container.querySelector('img'), null, 'should replace failed img with local placeholder');
    assert.equal(
      container.querySelector('[data-testid="feature-popup-streetview-badge"]'),
      null,
      'should hide Street View POV badge on error',
    );
    const unavailable = container.querySelector('[data-testid="feature-popup-streetview-unavailable"]');
    assert.ok(unavailable, 'should render local Street View Unavailable placeholder');
    assert.ok(unavailable.textContent?.includes('Street View Unavailable'));
    assert.deepEqual(findBlockedFallbackHosts(container.innerHTML), []);
  });

  it('renders local Street View Unavailable state and hides orientation HUD badge when modal image fails to load', async () => {
    const fetchedUrls: string[] = [];
    const container = await mountPopup({
      fetchImpl: (async (input: RequestInfo | URL) => {
        fetchedUrls.push(typeof input === 'string' ? input : input.toString());
        return new Response(
          JSON.stringify({ token: TEST_MEDIA_SIGNATURE, expiresInSeconds: 300 }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      }) as typeof fetch,
    });

    const showStreetViewBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Show Street View'),
    ) as HTMLButtonElement | undefined;
    assert.ok(showStreetViewBtn, 'should render Show Street View button');

    await act(async () => {
      showStreetViewBtn.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });

    assert.ok(fetchedUrls.includes('/api/maps/media-token'));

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
      env!.dom.window.document.querySelector('[data-testid="feature-popup-modal-orientation-badge"]'),
      'should show orientation badge before error',
    );

    await act(async () => {
      modalImg.dispatchEvent(new env!.dom.window.Event('error'));
    });

    assert.equal(
      env!.dom.window.document.querySelector('[data-testid="feature-popup-modal-orientation-badge"]'),
      null,
      'should hide orientation badge after error',
    );
    const modalUnavailable = env!.dom.window.document.querySelector(
      '[data-testid="feature-popup-modal-streetview-unavailable"]',
    );
    assert.ok(modalUnavailable, 'should render local modal Street View Unavailable state');
    assert.ok(modalUnavailable.textContent?.includes('Street View Unavailable'));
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
