/**
 * ============================================================
 * FILE: src/store/__tests__/overlayRegistryHudExclusivity.unit.test.tsx
 * PURPOSE:
 *   Unit tests for centralized map HUD exclusivity state in
 *   src/store/overlayRegistryStore.ts: monotonic sequence increments
 *   on requestHudExclusiveExpand, mount-time stale-event suppression
 *   in useHudExclusiveExpandSubscription, and typed window event bridge
 *   forwarding via forwardHudExclusiveExpandWindowEvent.
 *
 * RESPONSIBILITIES:
 *   - Verify requestHudExclusiveExpand increments seq monotonically,
 *     including repeated calls from the same source, and ignores empty sources
 *   - Verify newly mounted subscribers ignore prior lastExclusiveExpand state
 *     and only react to subsequent events with higher seq
 *   - Verify forwardHudExclusiveExpandWindowEvent forwards valid DOM events
 *     without `any` and ignores malformed or empty payloads
 *   - Verify only src/pages/app/MapPage.tsx registers a window listener for
 *     capewise:hud:exclusive-expand under src/
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/store/overlayRegistryStore.ts HUD exclusivity.
 *
 * KEY ELEMENTS:
 *   - useOverlayRegistry, HudExclusiveExpandSource, HUD_EXCLUSIVE_EXPAND_EVENT
 *   - forwardHudExclusiveExpandWindowEvent, useHudExclusiveExpandSubscription
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, jsdom, react, react-dom/client
 *   - @/store/overlayRegistryStore
 *
 * DATA FLOW:
 *   Input: store calls, React component mounts, and JSDOM CustomEvents
 *   Output: assertions on store state, callback invocations, and static listener count
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added quota-monitor-flyout and map-utilities-flyout coverage
 *     for HudExclusiveExpandSource, ControlFlyoutId, self-broadcast retention,
 *     and dismissal on external HUD expansion.
 *   - 2026-12-26: Initial unit tests for Zustand HUD exclusivity centralization.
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
  useOverlayRegistry,
  HUD_EXCLUSIVE_EXPAND_EVENT,
  forwardHudExclusiveExpandWindowEvent,
  useHudExclusiveExpandSubscription,
  type HudExclusiveExpandSource,
} from '@/store/overlayRegistryStore';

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
    Node: g.Node,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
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
      g.CustomEvent = prev.CustomEvent;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    },
  };
}

function collectSourceFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue;
      collectSourceFiles(fullPath, acc);
    } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) {
      acc.push(fullPath);
    }
  }
  return acc;
}

describe('overlayRegistryStore HUD exclusivity', () => {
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
    useOverlayRegistry.setState({
      lastExclusiveExpand: null,
      activeControlFlyout: 'none',
      isLegendExpanded: false,
      isMiniMapOpen: false,
    });
  });

  it('increments seq monotonically on repeated requestHudExclusiveExpand calls from the same source', () => {
    const knownSources: HudExclusiveExpandSource[] = [
      'time-series',
      'map-legend',
      'diagnostics-overlay',
      'draw-toolbar',
      'suitability-studio',
      'gis-agent',
      'market-chat',
      'map-controller',
      'fab-menu',
      'basemap-flyout',
      'viewpoints-3d-flyout',
      'camera-pad-flyout',
      'quota-monitor-flyout',
      'map-utilities-flyout',
    ];

    assert.equal(useOverlayRegistry.getState().lastExclusiveExpand, null);

    const observedSeqs: number[] = [];
    const unsubscribe = useOverlayRegistry.subscribe((state) => {
      if (state.lastExclusiveExpand) {
        observedSeqs.push(state.lastExclusiveExpand.seq);
      }
    });

    try {
      // Repeated expansions from the same source must each increment seq and notify
      useOverlayRegistry.getState().requestHudExclusiveExpand('time-series');
      assert.deepEqual(useOverlayRegistry.getState().lastExclusiveExpand, {
        source: 'time-series',
        seq: 1,
      });

      useOverlayRegistry.getState().requestHudExclusiveExpand('time-series');
      assert.deepEqual(useOverlayRegistry.getState().lastExclusiveExpand, {
        source: 'time-series',
        seq: 2,
      });

      // Empty or whitespace-only sources are ignored
      useOverlayRegistry.getState().requestHudExclusiveExpand('');
      useOverlayRegistry.getState().requestHudExclusiveExpand('   ');
      assert.deepEqual(useOverlayRegistry.getState().lastExclusiveExpand, {
        source: 'time-series',
        seq: 2,
      });

      // Verify all nine known source literals increment seq
      let expectedSeq = 2;
      for (const source of knownSources) {
        expectedSeq += 1;
        useOverlayRegistry.getState().requestHudExclusiveExpand(source);
        assert.deepEqual(useOverlayRegistry.getState().lastExclusiveExpand, {
          source,
          seq: expectedSeq,
        });
      }

      assert.equal(observedSeqs.length, 2 + knownSources.length);
      assert.equal(observedSeqs[0], 1);
      assert.equal(observedSeqs[1], 2);
      assert.equal(observedSeqs[observedSeqs.length - 1], expectedSeq);
    } finally {
      unsubscribe();
    }
  });

  it('suppresses pre-mount stale lastExclusiveExpand events and respects open guards on mount', async () => {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');

    // Emit an exclusive-expand event BEFORE the subscriber mounts
    useOverlayRegistry.getState().requestHudExclusiveExpand('gis-agent');
    assert.deepEqual(useOverlayRegistry.getState().lastExclusiveExpand, {
      source: 'gis-agent',
      seq: 1,
    });

    const received: string[] = [];
    let closedCount = 0;

    function TestSubscriber({ isOpen }: { isOpen: boolean }) {
      useHudExclusiveExpandSubscription((source) => {
        received.push(source);
        if (isOpen && (source === 'gis-agent' || source === 'market-chat')) {
          closedCount += 1;
        }
      });
      return React.createElement('div', { 'data-open': String(isOpen) });
    }

    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    // Mount while open: stale seq=1 must NOT trigger collapse
    await act(async () => {
      root.render(React.createElement(TestSubscriber, { isOpen: true }));
    });
    assert.deepEqual(received, []);
    assert.equal(closedCount, 0);

    // Unrelated store updates must NOT replay seq=1
    await act(async () => {
      useOverlayRegistry.getState().setLegendExpanded(true);
    });
    assert.deepEqual(received, []);
    assert.equal(closedCount, 0);

    // New event from the same source after mount increments seq=2 and triggers callback
    await act(async () => {
      useOverlayRegistry.getState().requestHudExclusiveExpand('gis-agent');
    });
    assert.deepEqual(received, ['gis-agent']);
    assert.equal(closedCount, 1);

    // Re-render as closed, emit seq=3, then re-open: already-seen seq=3 must not fire on re-open
    await act(async () => {
      root.render(React.createElement(TestSubscriber, { isOpen: false }));
    });
    await act(async () => {
      useOverlayRegistry.getState().requestHudExclusiveExpand('market-chat');
    });
    assert.deepEqual(received, ['gis-agent', 'market-chat']);
    assert.equal(closedCount, 1);

    await act(async () => {
      root.render(React.createElement(TestSubscriber, { isOpen: true }));
    });
    assert.equal(closedCount, 1);

    // Unmount and confirm no further notifications fire
    await unmountRoot();
    unmountRoot = null;
    useOverlayRegistry.getState().requestHudExclusiveExpand('gis-agent');
    assert.deepEqual(received, ['gis-agent', 'market-chat']);
    assert.equal(closedCount, 1);
  });

  it('forwards valid window capewise:hud:exclusive-expand events into the store and ignores invalid payloads', async () => {
    env = setupDom();
    const { createRoot } = await import('react-dom/client');

    const received: string[] = [];
    function BridgeSubscriber() {
      useHudExclusiveExpandSubscription((source) => {
        received.push(source);
      });
      return React.createElement('div');
    }

    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(React.createElement(BridgeSubscriber));
    });

    env.dom.window.addEventListener(
      HUD_EXCLUSIVE_EXPAND_EVENT,
      forwardHudExclusiveExpandWindowEvent,
    );

    try {
      // Invalid payloads must be ignored without mutating store state
      env.dom.window.dispatchEvent(new env.dom.window.Event(HUD_EXCLUSIVE_EXPAND_EVENT));
      env.dom.window.dispatchEvent(
        new env.dom.window.CustomEvent(HUD_EXCLUSIVE_EXPAND_EVENT, { detail: null }),
      );
      env.dom.window.dispatchEvent(
        new env.dom.window.CustomEvent(HUD_EXCLUSIVE_EXPAND_EVENT, { detail: {} }),
      );
      env.dom.window.dispatchEvent(
        new env.dom.window.CustomEvent(HUD_EXCLUSIVE_EXPAND_EVENT, { detail: { source: '' } }),
      );
      env.dom.window.dispatchEvent(
        new env.dom.window.CustomEvent(HUD_EXCLUSIVE_EXPAND_EVENT, { detail: { source: '   ' } }),
      );
      env.dom.window.dispatchEvent(
        new env.dom.window.CustomEvent(HUD_EXCLUSIVE_EXPAND_EVENT, { detail: { source: 42 } }),
      );

      assert.equal(useOverlayRegistry.getState().lastExclusiveExpand, null);
      assert.deepEqual(received, []);

      // Valid CustomEvent payloads forward to store and notify mounted subscribers
      await act(async () => {
        env!.dom.window.dispatchEvent(
          new env!.dom.window.CustomEvent(HUD_EXCLUSIVE_EXPAND_EVENT, {
            detail: { source: 'suitability-studio' },
          }),
        );
      });

      assert.deepEqual(useOverlayRegistry.getState().lastExclusiveExpand, {
        source: 'suitability-studio',
        seq: 1,
      });
      assert.deepEqual(received, ['suitability-studio']);

      // Repeated event from same source via window bridge also increments seq
      await act(async () => {
        env!.dom.window.dispatchEvent(
          new env!.dom.window.CustomEvent(HUD_EXCLUSIVE_EXPAND_EVENT, {
            detail: { source: 'suitability-studio' },
          }),
        );
      });

      assert.deepEqual(useOverlayRegistry.getState().lastExclusiveExpand, {
        source: 'suitability-studio',
        seq: 2,
      });
      assert.deepEqual(received, ['suitability-studio', 'suitability-studio']);
    } finally {
      env.dom.window.removeEventListener(
        HUD_EXCLUSIVE_EXPAND_EVENT,
        forwardHudExclusiveExpandWindowEvent,
      );
    }
  });

  it('keeps only a single window.addEventListener bridge for capewise:hud:exclusive-expand in src/', () => {
    const srcDir = path.resolve(process.cwd(), 'src');
    const files = collectSourceFiles(srcDir);
    const listenerFiles: string[] = [];

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      if (/addEventListener\s*\(\s*['"`]capewise:hud:exclusive-expand['"`]/.test(content)) {
        listenerFiles.push(path.relative(process.cwd(), file).replace(/\\/g, '/'));
      }
    }

    assert.deepEqual(listenerFiles, ['src/pages/app/MapPage.tsx']);
  });

  it('keeps quota-monitor-flyout and map-utilities-flyout mutually exclusive and dismisses them when external HUD surfaces expand', () => {
    const store = useOverlayRegistry.getState();

    // Opening quota-monitor-flyout sets activeControlFlyout and broadcasts exclusive expand
    store.setActiveControlFlyout('quota-monitor-flyout');
    assert.equal(useOverlayRegistry.getState().activeControlFlyout, 'quota-monitor-flyout');
    assert.equal(useOverlayRegistry.getState().lastExclusiveExpand?.source, 'quota-monitor-flyout');

    // Self-broadcast keeps quota-monitor-flyout open
    store.requestHudExclusiveExpand('quota-monitor-flyout');
    assert.equal(useOverlayRegistry.getState().activeControlFlyout, 'quota-monitor-flyout');

    // Switching to map-utilities-flyout replaces quota-monitor-flyout
    store.setActiveControlFlyout('map-utilities-flyout');
    assert.equal(useOverlayRegistry.getState().activeControlFlyout, 'map-utilities-flyout');
    assert.equal(useOverlayRegistry.getState().lastExclusiveExpand?.source, 'map-utilities-flyout');

    // Self-broadcast keeps map-utilities-flyout open
    store.requestHudExclusiveExpand('map-utilities-flyout');
    assert.equal(useOverlayRegistry.getState().activeControlFlyout, 'map-utilities-flyout');

    // External HUD surface expansion dismisses map-utilities-flyout
    store.requestHudExclusiveExpand('map-legend');
    assert.equal(useOverlayRegistry.getState().activeControlFlyout, 'none');

    // External HUD surface expansion also dismisses quota-monitor-flyout
    store.setActiveControlFlyout('quota-monitor-flyout');
    assert.equal(useOverlayRegistry.getState().activeControlFlyout, 'quota-monitor-flyout');
    store.requestHudExclusiveExpand('time-series');
    assert.equal(useOverlayRegistry.getState().activeControlFlyout, 'none');
  });
});
