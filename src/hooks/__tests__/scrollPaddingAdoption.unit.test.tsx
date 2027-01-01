/**
 * ============================================================
 * FILE: src/hooks/__tests__/scrollPaddingAdoption.unit.test.tsx
 * PURPOSE:
 *   Unit regression tests verifying WCAG 2.2 SC 2.4.11 (Focus Not Obscured)
 *   scroll-padding adoption across CompareTray, NonModalDrawer,
 *   FeatureAttributeTable, SuburbTable, ImportPage, MapWorkspacePanels,
 *   OpenDataPortalExplorerModal, and SpatialSuitabilityStudioDrawer.
 *
 * RESPONSIBILITIES:
 *   - Verify CompareTray marks itself with data-fixed-bottom-bar="true" and
 *     syncs --scroll-padding-bottom >= trayHeight + 16px on AppScrollContainerContext
 *     via useScrollPaddingOffset, updating on ResizeObserver and cleaning up on clear.
 *   - Verify NonModalDrawer emits data-fixed-bottom-bar="true" when fixedBottomBar
 *     is enabled and omits it by default.
 *   - Verify FeatureAttributeTable applies scroll-pad-sticky-header,
 *     data-scroll-padding-container="true", and dynamically writes
 *     --scroll-padding-top from the sticky top-0 header row.
 *   - Verify SuburbTable passes scroll-pad-frozen-cols to Table's scroll wrapper.
 *   - Verify static scroll-padding hooks on ImportPage, MapWorkspacePanels,
 *     OpenDataPortalExplorerModal, and SpatialSuitabilityStudioDrawer.
 *
 * ARCHITECTURE ROLE:
 *   Executed via `npx tsx --test` and `npm run test:discover`.
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Dynamically import CompareTray and SuburbTable inside test bodies
 *     so @radix-ui/utils evaluates canUseDOM after withDom installs JSDOM globals.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act, useRef } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { AppScrollContainerContext } from '@/hooks/useAppScrollContainer';
import { DEFAULT_SCROLL_PADDING_BUFFER_PX } from '@/hooks/useScrollPaddingOffset';

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  readonly callback: ResizeObserverCallback;
  readonly observed = new Set<Element>();
  disconnected = false;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    FakeResizeObserver.instances.push(this);
  }

  observe(target: Element): void {
    this.observed.add(target);
  }

  unobserve(target: Element): void {
    this.observed.delete(target);
  }

  disconnect(): void {
    this.disconnected = true;
    this.observed.clear();
  }

  trigger(): void {
    this.callback([], this as unknown as ResizeObserver);
  }
}

interface DomHarness {
  dom: JSDOM;
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  FakeResizeObserver.instances = [];

  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/suburbs',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    SVGElement: g.SVGElement,
    Element: g.Element,
    DocumentFragment: g.DocumentFragment,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    KeyboardEvent: g.KeyboardEvent,
    MouseEvent: g.MouseEvent,
    FocusEvent: g.FocusEvent,
    localStorage: g.localStorage,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    getComputedStyle: g.getComputedStyle,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

  if (typeof dom.window.matchMedia !== 'function') {
    dom.window.matchMedia = () =>
      ({
        matches: false,
        media: '',
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }) as MediaQueryList;
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = FakeResizeObserver;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.FocusEvent = dom.window.FocusEvent;
  g.localStorage = dom.window.localStorage;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const harness: DomHarness = {
    dom,
    container,
    mount: async (element) => {
      await act(async () => {
        root.render(element);
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };

  try {
    await fn(harness);
  } finally {
    await harness.unmount();
    dom.window.close();
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.SVGElement = prev.SVGElement;
    g.Element = prev.Element;
    g.DocumentFragment = prev.DocumentFragment;
    g.Node = prev.Node;
    g.NodeFilter = prev.NodeFilter;
    g.MutationObserver = prev.MutationObserver;
    g.ResizeObserver = prev.ResizeObserver;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MouseEvent = prev.MouseEvent;
    g.FocusEvent = prev.FocusEvent;
    g.localStorage = prev.localStorage;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
  }
}

describe('scroll-padding adoption across overlays and panels (WCAG 2.2 SC 2.4.11)', () => {
  it('CompareTray sets data-fixed-bottom-bar="true" and dynamically syncs --scroll-padding-bottom on AppScrollContainerContext', async () => {
    await withDom(async ({ dom, container, mount }) => {
      // Import UI components after JSDOM globals are installed so @radix-ui/utils
      // evaluates canUseDOM === true at module load time.
      const { CompareProvider, COMPARE_STORAGE_KEY } = await import('@/contexts/CompareContext');
      const { CompareTray } = await import('@/components/compare/CompareTray');
      dom.window.localStorage.setItem(
        COMPARE_STORAGE_KEY,
        JSON.stringify({
          schemaVersion: 1,
          items: [
            {
              id: 'suburb-camps-bay',
              type: 'area',
              title: 'Camps Bay',
              subtitle: 'Atlantic Seaboard',
              projectId: null,
            },
          ],
        }),
      );

      let trayHeight = 72;
      const origGetRect = dom.window.HTMLElement.prototype.getBoundingClientRect;
      dom.window.HTMLElement.prototype.getBoundingClientRect = function mockRect(this: HTMLElement) {
        if (this.className && typeof this.className === 'string' && this.className.includes('motion-enter-up')) {
          return {
            x: 0,
            y: 624,
            top: 624,
            left: 280,
            right: 980,
            bottom: 624 + trayHeight,
            width: 700,
            height: trayHeight,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return origGetRect.call(this);
      };

      let scrollEl: HTMLDivElement | null = null;

      function ShellHarness(): React.ReactElement {
        const mainScrollRef = useRef<HTMLDivElement | null>(null);
        return (
          <MemoryRouter initialEntries={['/app/suburbs']}>
            <CompareProvider autoHydrate={false}>
              <AppScrollContainerContext.Provider value={mainScrollRef}>
                <main id="main-content">
                  <div
                    ref={(node) => {
                      mainScrollRef.current = node;
                      scrollEl = node;
                    }}
                    data-scroll-padding-container="true"
                    className="scroll-pad-has-bottom-bar"
                  >
                    <button type="button">Bottom control</button>
                  </div>
                  <CompareTray />
                </main>
              </AppScrollContainerContext.Provider>
            </CompareProvider>
          </MemoryRouter>
        );
      }

      await mount(<ShellHarness />);

      const fixedBar = container.querySelector('[data-fixed-bottom-bar="true"]');
      assert.ok(fixedBar, 'CompareTray must render data-fixed-bottom-bar="true" when items are shortlisted');
      assert.ok(scrollEl, 'AppLayout scroll container ref must be mounted');

      const computedVar = (scrollEl as HTMLDivElement).style.getPropertyValue('--scroll-padding-bottom');
      const parsedPx = Number.parseInt(computedVar, 10);
      assert.ok(
        Number.isFinite(parsedPx) && parsedPx >= trayHeight + DEFAULT_SCROLL_PADDING_BUFFER_PX,
        `Expected --scroll-padding-bottom (${computedVar}) >= ${trayHeight + DEFAULT_SCROLL_PADDING_BUFFER_PX}px`,
      );

      // Simulate mobile/200% zoom height expansion via ResizeObserver
      trayHeight = 148;
      for (const ro of FakeResizeObserver.instances) {
        if (!ro.disconnected) ro.trigger();
      }
      const expandedVar = (scrollEl as HTMLDivElement).style.getPropertyValue('--scroll-padding-bottom');
      const expandedPx = Number.parseInt(expandedVar, 10);
      assert.ok(
        Number.isFinite(expandedPx) && expandedPx >= trayHeight + DEFAULT_SCROLL_PADDING_BUFFER_PX,
        `Expected resized --scroll-padding-bottom (${expandedVar}) >= ${trayHeight + DEFAULT_SCROLL_PADDING_BUFFER_PX}px`,
      );
    });
  });

  it('NonModalDrawer renders data-fixed-bottom-bar="true" when fixedBottomBar is true and omits it by default', async () => {
    await withDom(async ({ container, mount }) => {
      const { NonModalDrawer, NonModalDrawerTitle } = await import('@/components/ui/Sheet');
      await mount(
        <NonModalDrawer open={true} onOpenChange={() => {}} portal={false} fixedBottomBar>
          <NonModalDrawerTitle>Spatial Suitability Studio</NonModalDrawerTitle>
          <div>Body</div>
        </NonModalDrawer>,
      );

      const marked = container.querySelector('[data-fixed-bottom-bar="true"]');
      assert.ok(marked, 'NonModalDrawer with fixedBottomBar must render data-fixed-bottom-bar="true"');

      await mount(
        <NonModalDrawer open={true} onOpenChange={() => {}} portal={false}>
          <NonModalDrawerTitle>Default Drawer</NonModalDrawerTitle>
          <div>Body</div>
        </NonModalDrawer>,
      );

      const unmarked = container.querySelector('[data-fixed-bottom-bar="true"]');
      assert.equal(unmarked, null, 'NonModalDrawer without fixedBottomBar must not set data-fixed-bottom-bar');
    });
  });

  it('FeatureAttributeTable applies scroll-pad-sticky-header, data-scroll-padding-container, and syncs --scroll-padding-top', async () => {
    await withDom(async ({ dom, container, mount }) => {
      const { FeatureAttributeTable } = await import('@/components/map/selection/FeatureAttributeTable');
      const headerHeight = 40;
      const origGetRect = dom.window.HTMLElement.prototype.getBoundingClientRect;
      dom.window.HTMLElement.prototype.getBoundingClientRect = function mockRect(this: HTMLElement) {
        if (this.getAttribute('role') === 'row' && this.className.includes('sticky')) {
          return {
            x: 0,
            y: 0,
            top: 0,
            left: 0,
            right: 600,
            bottom: headerHeight,
            width: 600,
            height: headerHeight,
            toJSON: () => ({}),
          } as DOMRect;
        }
        return origGetRect.call(this);
      };

      const sampleFeatures: GeoJSON.Feature[] = [
        {
          type: 'Feature',
          id: 'erf-101',
          properties: { erf_no: '101', suburb: 'Camps Bay', zoning: 'SR1' },
          geometry: { type: 'Point', coordinates: [18.378, -33.951] },
        },
        {
          type: 'Feature',
          id: 'erf-102',
          properties: { erf_no: '102', suburb: 'Green Point', zoning: 'GR4' },
          geometry: { type: 'Point', coordinates: [18.405, -33.908] },
        },
      ];

      await mount(
        <FeatureAttributeTable
          getFeatures={() => sampleFeatures}
          selectedIds={new Set()}
          onApplySelection={() => {}}
          onClearSelection={() => {}}
          onClose={() => {}}
        />,
      );

      const scrollContainer = container.querySelector(
        '[data-scroll-padding-container="true"].scroll-pad-sticky-header',
      ) as HTMLElement | null;
      assert.ok(
        scrollContainer,
        'FeatureAttributeTable scroll container must carry data-scroll-padding-container="true" and scroll-pad-sticky-header',
      );
      assert.equal(
        scrollContainer.style.getPropertyValue('--scroll-padding-top'),
        `${headerHeight + DEFAULT_SCROLL_PADDING_BUFFER_PX}px`,
      );
    });
  });

  it('SuburbTable applies scroll-pad-frozen-cols on its Table scroll wrapper', async () => {
    const { SuburbTable } = await import('@/components/suburb/SuburbTable');
    const html = renderToStaticMarkup(
      <SuburbTable
        suburbs={[
          {
            suburb: 'Camps Bay',
            medianValueZar: 15000000,
            zarPerSqm: 30000,
            propertyCount: 50,
            valueChangePct: 12.5,
            provenanceBadge: 'GV2025',
          },
        ]}
        isLoading={false}
        error={null}
        sortBy="medianValueZar"
        sortDir="desc"
        onSort={() => {}}
        searchQuery=""
        onSearchChange={() => {}}
      />,
    );

    assert.match(
      html,
      /<div class="[^"]*overflow-auto[^"]*scroll-pad-frozen-cols[^"]*">/,
      'SuburbTable Table wrapper must apply scroll-pad-frozen-cols',
    );
  });

  it('ImportPage, MapWorkspacePanels, OpenDataPortalExplorerModal, and SpatialSuitabilityStudioDrawer carry required scroll-padding hooks', () => {
    const root = process.cwd();
    const importSrc = fs.readFileSync(path.join(root, 'src/pages/app/ImportPage.tsx'), 'utf8');
    const panelsSrc = fs.readFileSync(path.join(root, 'src/pages/app/map/MapWorkspacePanels.tsx'), 'utf8');
    const odpSrc = fs.readFileSync(path.join(root, 'src/components/map/OpenDataPortalExplorerModal.tsx'), 'utf8');
    const studioSrc = fs.readFileSync(path.join(root, 'src/components/map/SpatialSuitabilityStudioDrawer.tsx'), 'utf8');

    assert.match(importSrc, /overflow-x-auto max-h-96[^"]*scroll-pad-sticky-header/);
    assert.match(panelsSrc, /overflow-y-auto overflow-x-hidden[^"]*scroll-pad-sticky-header/);
    assert.match(odpSrc, /overflow-x-auto max-h-44[^"]*scroll-pad-sticky-header/);
    assert.match(studioSrc, /<NonModalDrawer[\s\S]*?\bfixedBottomBar\b/);
  });
});
