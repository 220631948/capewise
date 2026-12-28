/**
 * ============================================================
 * FILE: src/components/landing/cinematic/__tests__/InteractionHUD.unit.test.tsx
 * PURPOSE:
 *   Unit tests for InteractionHUD verifying that the standard telemetry bar
 *   hides when commercial sections enter the viewport (`hideStandardHud=true`)
 *   while preserving the `Resume Film` pill during free exploration mode.
 *
 * RESPONSIBILITIES:
 *   - Verify standard telemetry bar renders when hideStandardHud is false in CINEMATIC_SCROLL mode
 *   - Verify standard telemetry bar is hidden when hideStandardHud is true in CINEMATIC_SCROLL mode
 *   - Verify Resume Film pill remains visible when hideStandardHud is true in USER_EXPLORING mode
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/components/landing/cinematic/InteractionHUD.tsx.
 *
 * KEY ELEMENTS:
 *   - JSDOM render harness for InteractionHUD
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../InteractionHUD
 *
 * DATA FLOW:
 *   Input: InteractionHUD props (mode, hideStandardHud)
 *   Output: assertions on rendered HUD controls
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unit tests for hideStandardHud scoping in commercial sections.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { InteractionHUD } from '@/components/landing/cinematic/InteractionHUD';

const SAMPLE_POSE = {
  lng: 18.4241,
  lat: -33.9249,
  zoom: 12.5,
  pitch: 45,
  bearing: 0,
};

async function withHudDom(
  props: Partial<React.ComponentProps<typeof InteractionHUD>>,
  fn: (rootEl: HTMLElement) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });

  const keys = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'Node',
    'Element',
    'HTMLElement',
    'SVGElement',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, unknown>();
  for (const key of keys) {
    saved.set(key, g[key]);
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    await act(async () => {
      root.render(
        React.createElement(InteractionHUD, {
          currentPose: SAMPLE_POSE,
          activeActLabel: 'Act I · Table Bay',
          progress: 0.25,
          mode: 'CINEMATIC_SCROLL',
          onTakeFlight: () => {},
          onResumeFilm: () => {},
          ...props,
        })
      );
    });

    await fn(container);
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

describe('InteractionHUD', () => {
  it('renders the standard telemetry bar when hideStandardHud is false', async () => {
    await withHudDom({ mode: 'CINEMATIC_SCROLL', hideStandardHud: false }, async (rootEl) => {
      assert.match(rootEl.textContent || '', /EPSG:4326/);
      assert.match(rootEl.textContent || '', /Take Flight/);
    });
  });

  it('hides the standard telemetry bar when hideStandardHud is true in CINEMATIC_SCROLL mode', async () => {
    await withHudDom({ mode: 'CINEMATIC_SCROLL', hideStandardHud: true }, async (rootEl) => {
      assert.doesNotMatch(rootEl.textContent || '', /EPSG:4326/);
      assert.doesNotMatch(rootEl.textContent || '', /Take Flight/);
    });
  });

  it('keeps the Resume Film pill visible during USER_EXPLORING even when hideStandardHud is true', async () => {
    await withHudDom({ mode: 'USER_EXPLORING', hideStandardHud: true }, async (rootEl) => {
      assert.match(rootEl.textContent || '', /Free Exploration Active/);
      assert.match(rootEl.textContent || '', /Resume Film/);
    });
  });
});
