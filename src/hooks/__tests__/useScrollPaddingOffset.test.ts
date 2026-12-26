/**
 * ============================================================
 * FILE: src/hooks/__tests__/useScrollPaddingOffset.test.ts
 * PURPOSE:
 *   Unit test suite for useScrollPaddingOffset verifying ResizeObserver
 *   offset updates, >=1px thrash guard, window resize fallback, multi-ref
 *   summation, cleanup/restoration on unmount or disable, and focus safety.
 *
 * RESPONSIBILITIES:
 *   - Verify initial mount measures observed refs and writes CSS custom properties
 *     plus focus-ring buffer on document.documentElement or a target scroll container
 *   - Verify ResizeObserver callbacks update offsets when dimensions change by >=1px
 *     and skip redundant setProperty writes when change is <1px
 *   - Verify window resize fallback when ResizeObserver is unavailable
 *   - Verify cleanup disconnects ResizeObserver and restores prior CSS custom properties
 *     on unmount or when enabled toggles to false
 *   - Verify hook never alters document.activeElement
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite executing via Node test runner / tsx + jsdom.
 *
 * KEY ELEMENTS:
 *   - FakeResizeObserver controllable test double
 *   - withDom() jsdom + createRoot + act harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - jsdom
 *   - react, react-dom/client
 *   - ../useScrollPaddingOffset
 *
 * DATA FLOW:
 *   Input: Mocked element bounding rects, ResizeObserver triggers, prop updates
 *   Output: Assertions against inline CSS custom properties and observer lifecycle
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial unit test suite for useScrollPaddingOffset.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useScrollPaddingOffset.test.ts`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { StrictMode, act, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import {
  DEFAULT_SCROLL_PADDING_BUFFER_PX,
  useScrollPaddingOffset,
} from '../useScrollPaddingOffset';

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
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(
  fn: (h: DomHarness) => Promise<void>,
  options: { withResizeObserver?: boolean } = {},
): Promise<void> {
  const { withResizeObserver = true } = options;
  FakeResizeObserver.instances = [];

  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    ResizeObserver: g.ResizeObserver,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  if (withResizeObserver) {
    g.ResizeObserver = FakeResizeObserver;
  } else {
    delete g.ResizeObserver;
  }

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const harness: DomHarness = {
    dom,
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
    g.Node = prev.Node;
    if (prev.ResizeObserver === undefined) {
      delete g.ResizeObserver;
    } else {
      g.ResizeObserver = prev.ResizeObserver;
    }
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
  }
}

function mockElementRect(el: HTMLElement, rect: Partial<DOMRect>): void {
  const fullRect: DOMRect = {
    x: 0,
    y: 0,
    top: 0,
    left: 0,
    right: rect.width ?? 0,
    bottom: rect.height ?? 0,
    width: rect.width ?? 0,
    height: rect.height ?? 0,
    toJSON: () => ({}),
    ...rect,
  };
  el.getBoundingClientRect = () => fullRect;
}

describe('useScrollPaddingOffset', () => {
  it('syncs --scroll-padding-top on documentElement, avoids redundant writes, and cleans up on unmount', async () => {
    await withDom(async ({ dom, mount, unmount }) => {
      let headerHeight = 80;
      const measured: number[] = [];

      function HeaderHarness(): React.ReactElement {
        const headerRef = useRef<HTMLElement | null>(null);
        useScrollPaddingOffset({
          top: {
            refs: headerRef,
            onMeasure: (px) => measured.push(px),
          },
        });

        return React.createElement(
          'div',
          null,
          React.createElement('header', {
            ref: (node: HTMLElement | null) => {
              headerRef.current = node;
              if (node) {
                node.getBoundingClientRect = () =>
                  ({
                    x: 0,
                    y: 0,
                    top: 0,
                    left: 0,
                    right: 1280,
                    bottom: headerHeight,
                    width: 1280,
                    height: headerHeight,
                    toJSON: () => ({}),
                  }) as DOMRect;
              }
            },
          }),
          React.createElement('button', { id: 'focus-target', type: 'button' }, 'Focusable'),
        );
      }

      const htmlEl = dom.window.document.documentElement;
      const setPropertyCalls: Array<[string, string]> = [];
      const originalSetProperty = htmlEl.style.setProperty.bind(htmlEl.style);
      htmlEl.style.setProperty = (prop: string, value: string | null, priority?: string) => {
        setPropertyCalls.push([prop, value ?? '']);
        originalSetProperty(prop, value, priority);
      };

      await mount(React.createElement(StrictMode, null, React.createElement(HeaderHarness)));

      assert.equal(
        htmlEl.style.getPropertyValue('--scroll-padding-top'),
        `${80 + DEFAULT_SCROLL_PADDING_BUFFER_PX}px`,
      );
      assert.ok(FakeResizeObserver.instances.length > 0);
      const activeObserver = FakeResizeObserver.instances[FakeResizeObserver.instances.length - 1];
      assert.equal(activeObserver.disconnected, false);

      // Focus an element and verify ResizeObserver updates never move focus.
      const focusBtn = dom.window.document.getElementById('focus-target') as HTMLElement;
      focusBtn.focus();
      assert.equal(dom.window.document.activeElement, focusBtn);

      const writesBeforeSameSize = setPropertyCalls.length;
      // Trigger ResizeObserver with unchanged height (< 1px delta): must not write again.
      activeObserver.trigger();
      assert.equal(setPropertyCalls.length, writesBeforeSameSize);

      // Expand header (e.g. mobile nav open or 200% zoom) and trigger observer.
      headerHeight = 296;
      activeObserver.trigger();
      assert.equal(
        htmlEl.style.getPropertyValue('--scroll-padding-top'),
        `${296 + DEFAULT_SCROLL_PADDING_BUFFER_PX}px`,
      );
      assert.equal(setPropertyCalls.length, writesBeforeSameSize + 1);
      assert.equal(measured[measured.length - 1], 296);
      assert.equal(
        dom.window.document.activeElement,
        focusBtn,
        'ResizeObserver update must never move keyboard focus',
      );

      await unmount();
      assert.equal(activeObserver.disconnected, true);
      assert.equal(htmlEl.style.getPropertyValue('--scroll-padding-top'), '');
    });
  });

  it('updates custom scroll container bottom offset and resets when disabled', async () => {
    await withDom(async ({ dom, mount }) => {
      let setEnabledExternal: ((value: boolean) => void) | null = null;

      function SettingsHarness(): React.ReactElement {
        const [enabled, setEnabled] = useState(true);
        setEnabledExternal = setEnabled;
        const containerRef = useRef<HTMLDivElement | null>(null);
        const barRef = useRef<HTMLDivElement | null>(null);

        useScrollPaddingOffset({
          targetRef: containerRef,
          bottom: {
            refs: barRef,
            bufferPx: 12,
          },
          enabled,
          deps: [enabled],
        });

        return React.createElement(
          'div',
          { id: 'scroll-host', ref: containerRef },
          enabled
            ? React.createElement('div', {
                id: 'bottom-bar',
                ref: (node: HTMLDivElement | null) => {
                  barRef.current = node;
                  if (node) mockElementRect(node, { width: 1000, height: 72 });
                },
              })
            : null,
        );
      }

      await mount(React.createElement(SettingsHarness));

      const scrollHost = dom.window.document.getElementById('scroll-host') as HTMLElement;
      assert.equal(scrollHost.style.getPropertyValue('--scroll-padding-bottom'), '84px');
      assert.equal(
        dom.window.document.documentElement.style.getPropertyValue('--scroll-padding-bottom'),
        '',
        'explicit targetRef must not write to documentElement',
      );

      // Simulate switching to billing tab (enabled = false).
      await act(async () => {
        setEnabledExternal!(false);
      });

      assert.equal(scrollHost.style.getPropertyValue('--scroll-padding-bottom'), '');
      assert.ok(FakeResizeObserver.instances.every((obs) => obs.disconnected));
    });
  });

  it('sums multiple frozen column refs for scroll-padding-left', async () => {
    await withDom(async ({ dom, mount }) => {
      function TableHarness(): React.ReactElement {
        const wrapRef = useRef<HTMLDivElement | null>(null);
        const headerRef = useRef<HTMLDivElement | null>(null);
        const col1Ref = useRef<HTMLDivElement | null>(null);
        const col2Ref = useRef<HTMLDivElement | null>(null);
        const col3Ref = useRef<HTMLDivElement | null>(null);

        useScrollPaddingOffset({
          targetRef: wrapRef,
          top: { refs: headerRef, bufferPx: 8 },
          left: { refs: [col1Ref, col2Ref, col3Ref], bufferPx: 8 },
        });

        return React.createElement(
          'div',
          { id: 'table-wrap', ref: wrapRef },
          React.createElement('div', {
            ref: (node: HTMLDivElement | null) => {
              headerRef.current = node;
              if (node) mockElementRect(node, { width: 1200, height: 48 });
            },
          }),
          React.createElement('div', {
            ref: (node: HTMLDivElement | null) => {
              col1Ref.current = node;
              if (node) mockElementRect(node, { width: 44, height: 48 });
            },
          }),
          React.createElement('div', {
            ref: (node: HTMLDivElement | null) => {
              col2Ref.current = node;
              if (node) mockElementRect(node, { width: 44, height: 48 });
            },
          }),
          React.createElement('div', {
            ref: (node: HTMLDivElement | null) => {
              col3Ref.current = node;
              if (node) mockElementRect(node, { width: 110, height: 48 });
            },
          }),
        );
      }

      await mount(React.createElement(TableHarness));

      const wrap = dom.window.document.getElementById('table-wrap') as HTMLElement;
      assert.equal(wrap.style.getPropertyValue('--scroll-padding-top'), '56px');
      assert.equal(wrap.style.getPropertyValue('--scroll-padding-left'), '206px');
    });
  });

  it('falls back to window resize listener when ResizeObserver is unavailable', async () => {
    await withDom(
      async ({ dom, mount, unmount }) => {
        let headerHeight = 64;

        function FallbackHarness(): React.ReactElement {
          const headerRef = useRef<HTMLElement | null>(null);
          useScrollPaddingOffset({
            top: { refs: headerRef, bufferPx: 16 },
          });
          return React.createElement('header', {
            ref: (node: HTMLElement | null) => {
              headerRef.current = node;
              if (node) {
                node.getBoundingClientRect = () =>
                  ({
                    x: 0,
                    y: 0,
                    top: 0,
                    left: 0,
                    right: 390,
                    bottom: headerHeight,
                    width: 390,
                    height: headerHeight,
                    toJSON: () => ({}),
                  }) as DOMRect;
              }
            },
          });
        }

        await mount(React.createElement(FallbackHarness));

        const htmlEl = dom.window.document.documentElement;
        assert.equal(htmlEl.style.getPropertyValue('--scroll-padding-top'), '80px');

        headerHeight = 128;
        dom.window.dispatchEvent(new dom.window.Event('resize'));
        assert.equal(htmlEl.style.getPropertyValue('--scroll-padding-top'), '144px');

        await unmount();
        assert.equal(htmlEl.style.getPropertyValue('--scroll-padding-top'), '');
      },
      { withResizeObserver: false },
    );
  });
});
