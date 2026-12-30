/**
 * ============================================================
 * FILE: src/pages/__tests__/LandingDeferredSections.unit.test.tsx
 * PURPOSE:
 *   Regression tests for Landing off-screen section gating,
 *   LandingMiniMap dynamic Turf loading, and SceneOverlays deferred
 *   Turf-free municipal rates loading.
 *
 * RESPONSIBILITIES:
 *   - Verify DeferredSection does not mount children before intersection
 *   - Verify DeferredSection passes rootMargin '400px 0px', preserves minHeight,
 *     and disconnects after mounting once
 *   - Verify DeferredSection mounts immediately when IntersectionObserver is absent
 *   - Verify LandingMiniMap has no static @turf/* imports and dynamically computes
 *     buffer metrics only when onMetrics is provided
 *   - Verify SceneOverlays uses municipalRatesService (never SpatialComputationService)
 *     and renders canonical FY2026/27 computeCoctRates(4850000, residential) in Act IV
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { DeferredSection } from '@/pages/Landing';
import { LandingMiniMap } from '@/components/landing/LandingMiniMap';
import { SceneOverlays } from '@/components/landing/cinematic/SceneOverlays';
import { computeCoctRates } from '@/services/municipalRatesService';

interface MockObserverRecord {
  callback: IntersectionObserverCallback;
  options: IntersectionObserverInit | undefined;
  observed: Element[];
  disconnected: boolean;
}

async function withDom(
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevElement = globalThis.Element;
  const prevSVGElement = globalThis.SVGElement;
  const prevIntersectionObserver = globalThis.IntersectionObserver;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).SVGElement = dom.window.SVGElement;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  try {
    const container = dom.window.document.getElementById('app')!;
    await fn({ dom, container });
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).Element = prevElement;
    (globalThis as Record<string, unknown>).SVGElement = prevSVGElement;
    (globalThis as Record<string, unknown>).IntersectionObserver = prevIntersectionObserver;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('Landing deferred sections and Turf removal', () => {
  it('DeferredSection withholds children until IntersectionObserver fires with rootMargin 400px 0px and disconnects once mounted', async () => {
    await withDom(async ({ container }) => {
      const observers: MockObserverRecord[] = [];

      class MockIntersectionObserver implements IntersectionObserver {
        readonly root: Element | Document | null = null;
        readonly rootMargin: string;
        readonly thresholds: ReadonlyArray<number> = [0];
        private record: MockObserverRecord;

        constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
          this.rootMargin = options?.rootMargin ?? '0px';
          this.record = {
            callback,
            options,
            observed: [],
            disconnected: false,
          };
          observers.push(this.record);
        }

        observe(target: Element): void {
          this.record.observed.push(target);
        }

        unobserve(): void {}

        disconnect(): void {
          this.record.disconnected = true;
        }

        takeRecords(): IntersectionObserverEntry[] {
          return [];
        }
      }

      (globalThis as Record<string, unknown>).IntersectionObserver = MockIntersectionObserver;

      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      try {
        await act(async () => {
          root.render(
            <DeferredSection minHeight={680}>
              <section data-testid="deferred-child">Loaded Section</section>
            </DeferredSection>,
          );
        });

        assert.equal(observers.length, 1, 'Expected one IntersectionObserver instance');
        assert.equal(observers[0].options?.rootMargin, '400px 0px');
        assert.equal(observers[0].observed.length, 1);
        assert.equal(
          container.querySelector('[data-testid="deferred-child"]'),
          null,
          'Off-screen child must not mount before intersection',
        );
        const wrapper = container.firstElementChild as HTMLElement | null;
        assert.equal(wrapper?.style.minHeight, '680px');

        // Simulate intersection entering the viewport
        await act(async () => {
          const target = observers[0].observed[0];
          observers[0].callback(
            [
              {
                isIntersecting: true,
                target,
                boundingClientRect: {
                  top: 300,
                  bottom: 980,
                  left: 0,
                  right: 1200,
                  width: 1200,
                  height: 680,
                  x: 0,
                  y: 300,
                  toJSON: () => ({}),
                },
              } as IntersectionObserverEntry,
            ],
            {} as IntersectionObserver,
          );
        });

        assert.ok(
          container.querySelector('[data-testid="deferred-child"]'),
          'Child should mount after intersection',
        );
        assert.equal(observers[0].disconnected, true, 'Observer should disconnect after one-shot mount');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('DeferredSection stays unmounted at scrollY === 0 when target is below initial viewport and mounts once scrolled', async () => {
    await withDom(async ({ dom, container }) => {
      const observers: MockObserverRecord[] = [];

      class MockIntersectionObserver implements IntersectionObserver {
        readonly root: Element | Document | null = null;
        readonly rootMargin: string;
        readonly thresholds: ReadonlyArray<number> = [0];
        private record: MockObserverRecord;

        constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
          this.rootMargin = options?.rootMargin ?? '0px';
          this.record = { callback, options, observed: [], disconnected: false };
          observers.push(this.record);
        }

        observe(target: Element): void {
          this.record.observed.push(target);
        }
        unobserve(): void {}
        disconnect(): void {
          this.record.disconnected = true;
        }
        takeRecords(): IntersectionObserverEntry[] {
          return [];
        }
      }

      (globalThis as Record<string, unknown>).IntersectionObserver = MockIntersectionObserver;
      Object.defineProperty(dom.window, 'scrollY', { value: 0, configurable: true, writable: true });
      Object.defineProperty(dom.window, 'innerHeight', { value: 800, configurable: true, writable: true });

      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      try {
        await act(async () => {
          root.render(
            <DeferredSection minHeight={720}>
              <section data-testid="first-section">Workstations</section>
            </DeferredSection>,
          );
        });

        const target = observers[0].observed[0] as HTMLElement;
        target.getBoundingClientRect = () =>
          ({
            top: 880,
            bottom: 1600,
            left: 0,
            right: 1200,
            width: 1200,
            height: 720,
            x: 0,
            y: 880,
            toJSON: () => ({}),
          }) as DOMRect;

        // Initial observer callback fires inside 400px rootMargin while still below viewport at scrollY=0
        await act(async () => {
          observers[0].callback(
            [
              {
                isIntersecting: true,
                target,
                boundingClientRect: target.getBoundingClientRect(),
              } as unknown as IntersectionObserverEntry,
            ],
            {} as IntersectionObserver,
          );
        });

        assert.equal(
          container.querySelector('[data-testid="first-section"]'),
          null,
          'Below-the-fold section must not mount at scrollY=0 before scrolling',
        );

        // User begins scrolling
        Object.defineProperty(dom.window, 'scrollY', { value: 40, configurable: true, writable: true });
        await act(async () => {
          dom.window.dispatchEvent(new dom.window.Event('scroll'));
        });

        assert.ok(
          container.querySelector('[data-testid="first-section"]'),
          'Section should mount once user scrolls within prefetch margin',
        );
        assert.equal(observers[0].disconnected, true);
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('DeferredSection mounts children immediately when IntersectionObserver is unavailable', async () => {
    await withDom(async ({ container }) => {
      (globalThis as Record<string, unknown>).IntersectionObserver = undefined;

      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      try {
        await act(async () => {
          root.render(
            <DeferredSection minHeight={500}>
              <section data-testid="fallback-child">Accessible Content</section>
            </DeferredSection>,
          );
        });

        assert.ok(
          container.querySelector('[data-testid="fallback-child"]'),
          'Children must mount immediately when IntersectionObserver is unavailable',
        );
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('DeferredSection exposes anchorId while unmounted and suspended, removes placeholder id after lazy child mount, and fires onContentMount', async () => {
    await withDom(async ({ dom, container }) => {
      const observers: MockObserverRecord[] = [];

      class MockIntersectionObserver implements IntersectionObserver {
        readonly root: Element | Document | null = null;
        readonly rootMargin: string;
        readonly thresholds: ReadonlyArray<number> = [0];
        private record: MockObserverRecord;

        constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
          this.rootMargin = options?.rootMargin ?? '0px';
          this.record = { callback, options, observed: [], disconnected: false };
          observers.push(this.record);
        }

        observe(target: Element): void {
          this.record.observed.push(target);
        }
        unobserve(): void {}
        disconnect(): void {
          this.record.disconnected = true;
        }
        takeRecords(): IntersectionObserverEntry[] {
          return [];
        }
      }

      (globalThis as Record<string, unknown>).IntersectionObserver = MockIntersectionObserver;
      Object.defineProperty(dom.window, 'scrollY', { value: 0, configurable: true, writable: true });
      Object.defineProperty(dom.window, 'innerHeight', { value: 800, configurable: true, writable: true });

      let resolveLazy!: (mod: { default: React.ComponentType }) => void;
      const LazyPricing = React.lazy(
        () =>
          new Promise<{ default: React.ComponentType }>((resolve) => {
            resolveLazy = resolve;
          }),
      );

      let contentMountedCount = 0;
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      try {
        // 1. Unmounted placeholder state (forceMount=false, scrollY=0, no hash)
        await act(async () => {
          root.render(
            <DeferredSection
              label="Pricing"
              anchorId="pricing"
              forceMount={false}
              minHeight={1400}
              onContentMount={() => {
                contentMountedCount += 1;
              }}
            >
              <LazyPricing />
            </DeferredSection>,
          );
        });

        assert.equal(observers.length, 1, 'Expected observer when forceMount is false');
        const placeholderMatches = dom.window.document.querySelectorAll('#pricing');
        assert.equal(placeholderMatches.length, 1, 'Expected single #pricing element while unmounted');
        const placeholderEl = placeholderMatches[0] as HTMLElement;
        assert.equal(placeholderEl.tagName, 'DIV');
        assert.ok(
          placeholderEl.classList.contains('scroll-mt-20'),
          'Unmounted placeholder must include scroll-mt-20',
        );
        assert.equal(contentMountedCount, 0, 'onContentMount must not fire before mount');

        // 2. Flip forceMount to true -> observer disconnects, Suspense shows SectionSkeleton with #pricing
        await act(async () => {
          root.render(
            <DeferredSection
              label="Pricing"
              anchorId="pricing"
              forceMount={true}
              minHeight={1400}
              onContentMount={() => {
                contentMountedCount += 1;
              }}
            >
              <LazyPricing />
            </DeferredSection>,
          );
        });

        assert.equal(observers[0].disconnected, true, 'Observer must disconnect when forceMount becomes true');
        const skeletonMatches = dom.window.document.querySelectorAll('#pricing');
        assert.equal(skeletonMatches.length, 1, 'Expected single #pricing element while suspended');
        const skeletonEl = skeletonMatches[0] as HTMLElement;
        assert.equal(skeletonEl.tagName, 'DIV');
        assert.ok(
          skeletonEl.classList.contains('scroll-mt-20'),
          'SectionSkeleton must include scroll-mt-20',
        );
        assert.equal(contentMountedCount, 0, 'onContentMount must not fire while lazy child is suspended');

        // 3. Resolve lazy child -> SectionSkeleton unmounts and <section id="pricing"> is sole anchor
        await act(async () => {
          resolveLazy({
            default: () => <section id="pricing" data-testid="mounted-pricing">Pricing Plans</section>,
          });
          await Promise.resolve();
        });

        const mountedMatches = dom.window.document.querySelectorAll('#pricing');
        assert.equal(mountedMatches.length, 1, 'Must never have duplicate #pricing elements after mount');
        assert.equal(mountedMatches[0].tagName, 'SECTION', 'Mounted child <section> must own #pricing');
        assert.ok(
          container.querySelector('[data-testid="mounted-pricing"]'),
          'Lazy child content should be rendered',
        );
        assert.equal(contentMountedCount, 1, 'onContentMount must fire once lazy child commits');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('DeferredSection mounts immediately on initial render when forceMount is true without creating an observer', async () => {
    await withDom(async ({ dom, container }) => {
      const observers: MockObserverRecord[] = [];

      class MockIntersectionObserver implements IntersectionObserver {
        readonly root: Element | Document | null = null;
        readonly rootMargin: string;
        readonly thresholds: ReadonlyArray<number> = [0];
        private record: MockObserverRecord;

        constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
          this.rootMargin = options?.rootMargin ?? '0px';
          this.record = { callback, options, observed: [], disconnected: false };
          observers.push(this.record);
        }

        observe(target: Element): void {
          this.record.observed.push(target);
        }
        unobserve(): void {}
        disconnect(): void {
          this.record.disconnected = true;
        }
        takeRecords(): IntersectionObserverEntry[] {
          return [];
        }
      }

      (globalThis as Record<string, unknown>).IntersectionObserver = MockIntersectionObserver;
      Object.defineProperty(dom.window, 'scrollY', { value: 0, configurable: true, writable: true });

      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      try {
        await act(async () => {
          root.render(
            <DeferredSection anchorId="product-roadmap" forceMount={true} minHeight={1500}>
              <section id="product-roadmap" data-testid="roadmap-child">Roadmap</section>
            </DeferredSection>,
          );
        });

        assert.equal(observers.length, 0, 'Should not instantiate IntersectionObserver when forceMount is initially true');
        const matches = dom.window.document.querySelectorAll('#product-roadmap');
        assert.equal(matches.length, 1);
        assert.equal(matches[0].tagName, 'SECTION');
        assert.ok(container.querySelector('[data-testid="roadmap-child"]'));
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('LandingMiniMap has no static @turf/* imports and SceneOverlays does not import SpatialComputationService', () => {
    const miniMapSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/landing/LandingMiniMap.tsx'),
      'utf8',
    );
    const staticTurfImportRe = /^\s*import\s+(?!type\b)[^;\n]*from\s+['"]@turf\/[^'"]+['"]/gm;
    assert.deepEqual(
      miniMapSource.match(staticTurfImportRe) ?? [],
      [],
      'LandingMiniMap.tsx must not statically import @turf/*',
    );

    const sceneOverlaysSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/landing/cinematic/SceneOverlays.tsx'),
      'utf8',
    );
    assert.doesNotMatch(
      sceneOverlaysSource,
      /SpatialComputationService/,
      'SceneOverlays.tsx must not import SpatialComputationService',
    );
    assert.match(
      sceneOverlaysSource,
      /import\(['"]@\/services\/municipalRatesService['"]\)/,
      'SceneOverlays.tsx must dynamically import municipalRatesService',
    );
  });

  it('LandingMiniMap renders 500m buffer without onMetrics and computes Turf metrics dynamically when onMetrics is provided', async () => {
    await withDom(async ({ container }) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      try {
        // Without onMetrics
        await act(async () => {
          root.render(
            React.createElement(LandingMiniMap, {
              center: [18.4241, -33.9249],
              erfNumber: 'ERF 1029',
              zoningCode: 'GR1',
              height: 180,
            }),
          );
        });
        assert.match(container.textContent ?? '', /500m buffer/);

        // With onMetrics
        const received: Array<{ latencyMs: number; bufferFeature: GeoJSON.Feature<GeoJSON.Polygon> | null }> = [];
        await act(async () => {
          root.render(
            React.createElement(LandingMiniMap, {
              center: [18.4241, -33.9249],
              erfNumber: 'ERF 1029',
              zoningCode: 'GR1',
              height: 260,
              onMetrics: (m) => {
                received.push(m);
              },
            }),
          );
        });

        // Wait briefly for dynamic @turf/* imports to resolve
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 100));
        });

        assert.ok(received.length >= 1, 'Expected onMetrics callback to fire');
        const latest = received[received.length - 1];
        assert.ok(latest.latencyMs > 0, `Expected positive latencyMs, got ${latest.latencyMs}`);
        assert.equal(latest.bufferFeature?.geometry.type, 'Polygon');
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('SceneOverlays renders canonical FY2026/27 computeCoctRates rate figure in Act IV', async () => {
    await withDom(async ({ container }) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);
      const expected = computeCoctRates({
        marketValueZar: 4850000,
        category: 'residential',
        includeFixedUtilities: false,
      }).monthlyRatesZar.toFixed(2);

      try {
        await act(async () => {
          root.render(
            React.createElement(SceneOverlays, {
              progress: 0.65,
              reduceMotion: true,
            }),
          );
        });

        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 100));
        });

        assert.match(
          container.textContent ?? '',
          new RegExp(`R\\s*${expected.replace('.', '\\.')}/mo`),
          `Expected Act IV readout to display R ${expected}/mo`,
        );
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });
});
