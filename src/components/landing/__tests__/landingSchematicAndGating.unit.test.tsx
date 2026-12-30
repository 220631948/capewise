/**
 * ============================================================
 * FILE: src/components/landing/__tests__/landingSchematicAndGating.unit.test.tsx
 * PURPOSE:
 *   Unit and regression tests for the pure ParcelSchematicPreview split,
 *   LandingMiniMap Turf onMetrics preservation, SceneOverlays scroll-gated
 *   coctFY2025 import + null safety, and Landing commercial section gating
 *   including navigator.connection?.saveData prefetch suppression.
 *
 * RESPONSIBILITIES:
 *   - Verify ParcelSchematicPreview has zero @turf/* or SpatialComputationService
 *     imports and renders the SVG schematic, badges, coordinates, and latency HUD
 *   - Verify CustomerSolutionsSection has zero references to LandingMiniMap,
 *     @turf/*, or SpatialComputationService
 *   - Verify LandingMiniMap preserves onMetrics({ latencyMs, bufferFeature })
 *     for valid Cape Town EPSG:4326 coordinates and rejects Null Island [0, 0]
 *   - Verify shouldPrefetchCommercialSections respects navigator.connection?.saveData
 *   - Verify SceneOverlays imports municipalRatesService (not SpatialComputationService),
 *     gates loading on progress >= 0.45, and renders safely before rate resolves
 *   - Verify A11yManager skip link fires onSkipLinkIntent on focus and click
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { createRoot } from 'react-dom/client';
import { ParcelSchematicPreview } from '@/components/landing/ParcelSchematicPreview';
import { LandingMiniMap } from '@/components/landing/LandingMiniMap';
import {
  COMMERCIAL_SECTION_MIN_HEIGHTS,
  COMMERCIAL_SECTION_OBSERVER_OPTIONS,
  shouldPrefetchCommercialSections,
} from '@/components/landing/commercialSectionGating';
import { SceneOverlays } from '@/components/landing/cinematic/SceneOverlays';
import { A11yManager } from '@/components/landing/cinematic/A11yManager';
import { MotionPreferenceProvider } from '@/contexts/MotionPreferenceContext';

const ROOT = process.cwd();

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    mount: (el: React.ReactElement) => Promise<void>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevElement = globalThis.Element;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevSVGElement = globalThis.SVGElement;
  const prevNode = globalThis.Node;
  const prevGetComputedStyle = globalThis.getComputedStyle;
  const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: dom.window });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: dom.window.document });
  Object.defineProperty(globalThis, 'Element', { configurable: true, value: dom.window.Element });
  Object.defineProperty(globalThis, 'HTMLElement', { configurable: true, value: dom.window.HTMLElement });
  Object.defineProperty(globalThis, 'SVGElement', { configurable: true, value: dom.window.SVGElement });
  Object.defineProperty(globalThis, 'Node', { configurable: true, value: dom.window.Node });
  Object.defineProperty(globalThis, 'getComputedStyle', { configurable: true, value: dom.window.getComputedStyle });

  Object.defineProperty(dom.window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: () => ({
      matches: false,
      media: '',
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });

  const container = dom.window.document.getElementById('root') as HTMLElement;
  const root = createRoot(container);

  const mount = async (el: React.ReactElement) => {
    await act(async () => {
      root.render(el);
    });
  };

  try {
    await fn({ dom, container, mount });
  } finally {
    await act(async () => {
      root.unmount();
    });
    Object.defineProperty(globalThis, 'window', { configurable: true, value: prevWindow });
    Object.defineProperty(globalThis, 'document', { configurable: true, value: prevDocument });
    Object.defineProperty(globalThis, 'Element', { configurable: true, value: prevElement });
    Object.defineProperty(globalThis, 'HTMLElement', { configurable: true, value: prevHTMLElement });
    Object.defineProperty(globalThis, 'SVGElement', { configurable: true, value: prevSVGElement });
    Object.defineProperty(globalThis, 'Node', { configurable: true, value: prevNode });
    Object.defineProperty(globalThis, 'getComputedStyle', { configurable: true, value: prevGetComputedStyle });
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    dom.window.close();
  }
}

describe('ParcelSchematicPreview & Turf isolation', () => {
  it('ParcelSchematicPreview has zero @turf/* or SpatialComputationService imports', () => {
    const src = fs.readFileSync(
      path.join(ROOT, 'src/components/landing/ParcelSchematicPreview.tsx'),
      'utf8',
    );
    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
    assert.doesNotMatch(codeOnly, /@turf\//, 'ParcelSchematicPreview must not import @turf/*');
    assert.doesNotMatch(
      codeOnly,
      /SpatialComputationService/,
      'ParcelSchematicPreview must not reference SpatialComputationService',
    );
  });

  it('CustomerSolutionsSection has zero references to LandingMiniMap, @turf/*, or SpatialComputationService', () => {
    const src = fs.readFileSync(
      path.join(ROOT, 'src/components/landing/CustomerSolutionsSection.tsx'),
      'utf8',
    );
    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
    assert.doesNotMatch(codeOnly, /LandingMiniMap/, 'CustomerSolutionsSection must not reference LandingMiniMap');
    assert.doesNotMatch(codeOnly, /@turf\//, 'CustomerSolutionsSection must not import @turf/*');
    assert.doesNotMatch(
      codeOnly,
      /SpatialComputationService/,
      'CustomerSolutionsSection must not reference SpatialComputationService',
    );
    assert.match(
      codeOnly,
      /ParcelSchematicPreview/,
      'CustomerSolutionsSection must render ParcelSchematicPreview',
    );
  });

  it('ParcelSchematicPreview renders exact SVG schematic structure, badges, coordinates, and latency HUD', async () => {
    await withDom(async ({ container, mount }) => {
      await mount(
        <ParcelSchematicPreview
          center={[18.4721, -34.0531]}
          erfNumber="Erf 1029"
          zoningCode="SR1"
          height={180}
        />,
      );

      const wrapper = container.querySelector('[role="img"]');
      assert.ok(wrapper, 'Expected role="img" wrapper');
      assert.equal(
        wrapper.getAttribute('aria-label'),
        'Illustrative parcel schematic for Erf 1029 (SR1)',
      );
      assert.equal((wrapper as HTMLElement).style.height, '180px');

      const svg = container.querySelector('svg');
      assert.ok(svg, 'Expected inline SVG schematic');
      assert.equal(svg.getAttribute('viewBox'), '0 0 400 260');
      assert.ok(svg.querySelector('circle[r="95"]'), 'Expected fixed r=95 buffer circle');
      assert.ok(svg.querySelector('polygon'), 'Expected inspected parcel polygon');

      const text = container.textContent ?? '';
      assert.match(text, /Erf 1029/);
      assert.match(text, /SR1/);
      assert.match(text, /18\.4721°, -34\.0531°/);
      assert.match(text, /500m buffer/);

      await mount(
        <ParcelSchematicPreview
          center={[18.4721, -34.0531]}
          erfNumber="Erf 1029"
          zoningCode="SR1"
          height={260}
          latencyMs={1.25}
        />,
      );
      assert.match(container.textContent ?? '', /1\.25ms compute/);
    });
  });

  it('LandingMiniMap preserves Turf onMetrics callback for valid coordinates and rejects Null Island', async () => {
    await withDom(async ({ mount }) => {
      const received: Array<{ latencyMs: number; bufferFeature: GeoJSON.Feature<GeoJSON.Polygon> | null }> = [];
      await mount(
        <LandingMiniMap
          center={[18.4721, -34.0531]}
          erfNumber="Erf 1029"
          zoningCode="SR1"
          height={260}
          onMetrics={(m) => received.push(m)}
        />,
      );

      assert.equal(received.length, 1);
      assert.ok(received[0].latencyMs > 0, 'Expected positive latencyMs');
      assert.equal(received[0].bufferFeature?.type, 'Feature');
      assert.equal(received[0].bufferFeature?.geometry.type, 'Polygon');
      assert.equal(
        received[0].bufferFeature?.geometry.coordinates[0].length,
        65,
        'Expected 64-step closed polygon ring (65 coordinates)',
      );

      await mount(
        <LandingMiniMap
          center={[0, 0]}
          erfNumber="Erf 0"
          zoningCode="SR1"
          height={260}
          onMetrics={(m) => received.push(m)}
        />,
      );

      assert.equal(received.length, 2);
      assert.equal(received[1].latencyMs, 0);
      assert.equal(received[1].bufferFeature, null);
    });
  });
});

describe('Commercial section gating & saveData prefetch', () => {
  it('shouldPrefetchCommercialSections skips prefetching when navigator.connection.saveData is true', () => {
    assert.equal(shouldPrefetchCommercialSections({ connection: { saveData: true } }), false);
    assert.equal(shouldPrefetchCommercialSections({ connection: { saveData: false } }), true);
    assert.equal(shouldPrefetchCommercialSections({ connection: {} }), true);
    assert.equal(shouldPrefetchCommercialSections({}), true);
    assert.equal(shouldPrefetchCommercialSections(undefined), true);
  });

  it('configures rootMargin 400px 0px and stable positive minHeight placeholders for all 10 sections', () => {
    assert.equal(COMMERCIAL_SECTION_OBSERVER_OPTIONS.rootMargin, '400px 0px');
    const heights = Object.values(COMMERCIAL_SECTION_MIN_HEIGHTS);
    assert.equal(heights.length, 10);
    for (const h of heights) {
      assert.ok(h >= 300, `Expected stable placeholder minHeight >= 300px, got ${h}`);
    }
  });

  it('A11yManager skip link triggers onSkipLinkIntent on focus and click', async () => {
    await withDom(async ({ container, mount }) => {
      const intents: Array<'focus' | 'click'> = [];
      await mount(
        <MotionPreferenceProvider>
          <A11yManager activeActLabel="Act I" onSkipLinkIntent={(kind) => intents.push(kind)} />
        </MotionPreferenceProvider>,
      );

      const skipLink = container.querySelector('a[href="#commercial-sections"]') as HTMLAnchorElement | null;
      assert.ok(skipLink, 'Expected skip link targeting #commercial-sections');

      await act(async () => {
        skipLink.focus();
        skipLink.dispatchEvent(new window.FocusEvent('focus', { bubbles: true }));
        skipLink.click();
      });

      assert.ok(intents.includes('focus'), `Expected focus intent, got ${JSON.stringify(intents)}`);
      assert.ok(intents.includes('click'), `Expected click intent, got ${JSON.stringify(intents)}`);
    });
  });
});

describe('SceneOverlays Act IV rate loading & null safety', () => {
  it('imports municipalRatesService dynamically gated on progress >= 0.45 and never SpatialComputationService', () => {
    const src = fs.readFileSync(
      path.join(ROOT, 'src/components/landing/cinematic/SceneOverlays.tsx'),
      'utf8',
    );
    const codeOnly = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
    assert.doesNotMatch(
      codeOnly,
      /SpatialComputationService/,
      'SceneOverlays must not import SpatialComputationService',
    );
    assert.match(
      codeOnly,
      /import\(['"]@\/services\/municipalRatesService['"]\)/,
      'SceneOverlays must dynamically import municipalRatesService',
    );
    assert.match(
      codeOnly,
      /progress\s*>=\s*0\.45/,
      'SceneOverlays must gate coctFY2025 import on progress >= 0.45',
    );
  });

  it('renders Act IV safely before gardensRate resolves and populates monthly rates after import', async () => {
    await withDom(async ({ container, mount }) => {
      await mount(<SceneOverlays progress={0.65} reduceMotion />);
      // Should not throw when gardensRate is null on initial render of Act IV
      assert.match(container.textContent ?? '', /Target Property Due Diligence/);

      // Wait for dynamic import('@/services/municipalRatesService') to settle
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
      assert.match(container.textContent ?? '', /R\s+\d+\.\d{2}\/mo/);
    });
  });
});
