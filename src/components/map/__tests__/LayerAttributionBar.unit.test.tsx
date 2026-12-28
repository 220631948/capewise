/**
 * ============================================================
 * FILE: src/components/map/__tests__/LayerAttributionBar.unit.test.tsx
 * PURPOSE:
 *   Unit tests for LayerAttributionBar verifying safe fallback attribution
 *   when an active layer omits its license field and exact display when a
 *   license is explicitly provided.
 *
 * RESPONSIBILITIES:
 *   - Verify layers without a license never render 'City of Cape Town Open Data Policy'
 *   - Verify layers without a license render 'Licence unverified — verify custodian terms'
 *   - Verify layers with an explicit license display that license verbatim
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/components/map/LayerAttributionBar.tsx.
 *
 * KEY ELEMENTS:
 *   - LayerAttributionBar, ActiveInjectedLayer
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/map/LayerAttributionBar
 *
 * DATA FLOW:
 *   Input: synthetic ActiveInjectedLayer props
 *   Output: DOM assertions on expanded metadata drawer
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to verify removal of misleading City of Cape Town
 *     Open Data Policy fallback attribution.
 *
 * AI AGENT NOTES:
 *   - Sets up JSDOM globals before dynamic React/component import for Radix safety.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { ActiveInjectedLayer } from '@/components/map/LayerAttributionBar';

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
  const keys = [
    'window',
    'document',
    'HTMLElement',
    'Element',
    'Node',
    'NodeFilter',
    'Event',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const prev: Record<string, unknown> = {};
  for (const k of keys) prev[k] = g[k];

  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);

  (dom.window as unknown as Record<string, unknown>).requestAnimationFrame = raf;
  (dom.window as unknown as Record<string, unknown>).cancelAnimationFrame = caf;

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const k of keys) g[k] = prev[k];
      dom.window.close();
    },
  };
}

describe('LayerAttributionBar', () => {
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
  });

  async function renderBar(activeLayers: ActiveInjectedLayer[]) {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');
    const { LayerAttributionBar } = await import('@/components/map/LayerAttributionBar');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(
        <LayerAttributionBar activeLayers={activeLayers} onRemoveLayer={() => {}} />
      );
    });

    const expandBtn = env.container.querySelector(
      'button[aria-label="Expand attribution details"]'
    ) as HTMLButtonElement | null;
    assert.ok(expandBtn, 'Expected expand attribution details button');

    await act(async () => {
      expandBtn.click();
    });

    return env.container;
  }

  it('displays unverified licence notice and never City of Cape Town Open Data Policy when layer.license is undefined', async () => {
    const layerWithoutLicense: ActiveInjectedLayer = {
      id: 'wcg-custom-layer',
      title: 'Provincial Cadastre',
      attribution: 'Western Cape Government',
      provenance: 'live_external_layer',
    };

    const container = await renderBar([layerWithoutLicense]);
    const text = container.textContent ?? '';
    assert.ok(
      text.includes('Licence unverified — verify custodian terms'),
      `Expected unverified licence notice in rendered text: ${text}`
    );
    assert.ok(
      !text.includes('City of Cape Town Open Data Policy'),
      `Layer without license must never fall back to City of Cape Town Open Data Policy: ${text}`
    );
  });

  it('displays explicit layer.license verbatim when provided', async () => {
    const layerWithLicense: ActiveInjectedLayer = {
      id: 'osm-transport',
      title: 'OSM Transit',
      attribution: '© OpenStreetMap contributors',
      provenance: 'cached_layer',
      license: 'ODbL 1.0',
    };

    const container = await renderBar([layerWithLicense]);
    const text = container.textContent ?? '';
    assert.ok(text.includes('ODbL 1.0'), `Expected explicit license in rendered text: ${text}`);
    assert.ok(!text.includes('Licence unverified — verify custodian terms'));
  });
});
