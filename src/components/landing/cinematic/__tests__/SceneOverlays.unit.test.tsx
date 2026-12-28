/**
 * ============================================================
 * FILE: src/components/landing/cinematic/__tests__/SceneOverlays.unit.test.tsx
 * PURPOSE:
 *   Unit tests for SceneOverlays verifying safe Act IV rendering while
 *   gardensRate is null (loading), resolved, or rejected (chunk load error),
 *   plus alignment with FY2026/27 post-SAPOA uniform rating factors copy.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import type { SceneOverlaysProps } from '@/components/landing/cinematic/SceneOverlays';

async function withSceneOverlaysDom(
  props: SceneOverlaysProps,
  fn: (ctx: { dom: JSDOM; container: HTMLElement }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
  });

  const keys = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'HTMLElement',
    'Element',
    'Node',
    'SVGElement',
    'getComputedStyle',
    'matchMedia',
    'IntersectionObserver',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, unknown>();
  for (const key of keys) {
    saved.set(key, g[key]);
  }

  class MockIntersectionObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  const mockMatchMedia = () => ({
    matches: true,
    media: '(prefers-reduced-motion: reduce)',
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });

  (dom.window as unknown as Record<string, unknown>).matchMedia = mockMatchMedia;
  (dom.window as unknown as Record<string, unknown>).IntersectionObserver = MockIntersectionObserver;

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.SVGElement = dom.window.SVGElement;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.matchMedia = mockMatchMedia;
  g.IntersectionObserver = MockIntersectionObserver;
  g.requestAnimationFrame = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const { SceneOverlays } = await import('@/components/landing/cinematic/SceneOverlays');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/'] },
          React.createElement(SceneOverlays, props)
        )
      );
    });

    await fn({ dom, container });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of keys) {
      g[key] = saved.get(key);
    }
    dom.window.close();
  }
}

describe('SceneOverlays', () => {
  it('renders Act IV loading placeholder without throwing when gardensRate is still null', async () => {
    let resolveRate: ((val: { monthlyRatesZar: number }) => void) | null = null;
    const pendingLoader = () =>
      new Promise<{ monthlyRatesZar: number }>((resolve) => {
        resolveRate = resolve;
      });

    await withSceneOverlaysDom(
      { progress: 0.7, reduceMotion: true, loadGardensRate: pendingLoader },
      async ({ container }) => {
        const loadingText = container.textContent ?? '';
        assert.ok(loadingText.includes('Target Property Due Diligence'), 'Act IV card must render');
        assert.ok(
          loadingText.includes('Calculating…'),
          'Act IV must show a loading placeholder while gardensRate is null'
        );
        assert.ok(
          loadingText.includes('FY2026/27 post-SAPOA uniform'),
          'Act IV copy must cite FY2026/27 post-SAPOA uniform rating factors'
        );
        assert.ok(!loadingText.includes('FY2025'), 'Act IV copy must not cite stale FY2025');

        await act(async () => {
          resolveRate?.({ monthlyRatesZar: 2471 });
          await Promise.resolve();
        });

        const resolvedText = container.textContent ?? '';
        assert.ok(
          resolvedText.includes('R 2471.00/mo'),
          'Act IV must render the resolved monthly rate once loaded'
        );
      }
    );
  });

  it('renders safe fallback string without throwing when dynamic rate import fails', async () => {
    const failingLoader = () => Promise.reject(new Error('ChunkLoadError'));

    await withSceneOverlaysDom(
      { progress: 0.7, reduceMotion: true, loadGardensRate: failingLoader },
      async ({ container }) => {
        await act(async () => {
          await Promise.resolve();
        });

        const text = container.textContent ?? '';
        assert.ok(
          text.includes('Unavailable — see /rates'),
          'Act IV must render a safe fallback string on dynamic import failure'
        );
      }
    );
  });

  it('cites FY2026/27 post-SAPOA uniform rating factors in Act I inspect card', async () => {
    const resolvedLoader = () => Promise.resolve({ monthlyRatesZar: 2471 });

    await withSceneOverlaysDom(
      { progress: 0.05, reduceMotion: true, loadGardensRate: resolvedLoader },
      async ({ container }) => {
        const waypointBtn = container.querySelector(
          '[aria-label="Urban intelligence inspect points"] button'
        ) as HTMLButtonElement | null;
        assert.ok(waypointBtn, 'Act I waypoint inspect button must exist');

        await act(async () => {
          waypointBtn.click();
        });

        const text = container.textContent ?? '';
        assert.ok(
          text.includes('FY2026/27 post-SAPOA uniform rating factors'),
          'Act I inspect card must cite FY2026/27 post-SAPOA uniform rating factors'
        );
        assert.ok(!text.includes('FY2025'), 'Act I inspect card must not cite stale FY2025');
      }
    );
  });
});
