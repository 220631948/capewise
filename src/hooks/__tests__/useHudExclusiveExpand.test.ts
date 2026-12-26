/**
 * ============================================================
 * FILE: src/hooks/__tests__/useHudExclusiveExpand.test.ts
 * PURPOSE:
 *   Unit test suite for `dispatchHudExclusiveExpand` and `useHudExclusiveExpand`.
 *
 * RESPONSIBILITIES:
 *   - Verify `dispatchHudExclusiveExpand` emits the exact event name and detail payload
 *   - Verify SSR safety when `window` is undefined
 *   - Verify `useHudExclusiveExpand` invokes the latest callback with typed source values
 *   - Verify empty, missing, whitespace, and non-string detail payloads are ignored
 *   - Verify `enabled` toggling and unmount cleanup remove window listeners
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executing via `npx tsx --test` with JSDOM.
 *
 * KEY ELEMENTS:
 *   - withDom() JSDOM + React 19 createRoot + act test harness
 *   - dispatchHudExclusiveExpand and useHudExclusiveExpand test cases
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - jsdom
 *   - react, react-dom/client
 *   - ../useHudExclusiveExpand
 *
 * DATA FLOW:
 *   Input: Dispatched CustomEvents and React render/prop transitions
 *   Output: Assertions on received source identifiers and listener lifecycle
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Initial unit test suite for HUD exclusive-expand hook extraction.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useHudExclusiveExpand.test.ts`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  HUD_EXCLUSIVE_EXPAND_EVENT,
  dispatchHudExclusiveExpand,
  useHudExclusiveExpand,
  type HudExclusiveExpandSource,
} from '../useHudExclusiveExpand';

interface DomHarness {
  dom: JSDOM;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    CustomEvent: g.CustomEvent,
    Event: g.Event,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.CustomEvent = dom.window.CustomEvent;
  g.Event = dom.window.Event;
  g.IS_REACT_ACT_ENVIRONMENT = true;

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
    g.CustomEvent = prev.CustomEvent;
    g.Event = prev.Event;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
  }
}

interface ListenerProbeProps {
  onSource: (source: HudExclusiveExpandSource) => void;
  enabled?: boolean;
}

function ListenerProbe({ onSource, enabled = true }: ListenerProbeProps): React.ReactElement {
  useHudExclusiveExpand(onSource, enabled);
  return React.createElement('div', null, 'probe');
}

describe('dispatchHudExclusiveExpand', () => {
  it('dispatches a CustomEvent with HUD_EXCLUSIVE_EXPAND_EVENT and { detail: { source } }', async () => {
    await withDom(async ({ dom }) => {
      const received: Array<{ type: string; detail: unknown }> = [];
      const listener: EventListener = (event) => {
        received.push({
          type: event.type,
          detail: (event as CustomEvent).detail,
        });
      };

      dom.window.addEventListener(HUD_EXCLUSIVE_EXPAND_EVENT, listener);
      try {
        dispatchHudExclusiveExpand('suitability-studio');
      } finally {
        dom.window.removeEventListener(HUD_EXCLUSIVE_EXPAND_EVENT, listener);
      }

      assert.equal(received.length, 1);
      assert.equal(HUD_EXCLUSIVE_EXPAND_EVENT, ['capewise', 'hud', 'exclusive-expand'].join(':'));
      assert.equal(received[0].type, HUD_EXCLUSIVE_EXPAND_EVENT);
      assert.deepEqual(received[0].detail, { source: 'suitability-studio' });
    });
  });

  it('no-ops safely when window is undefined', () => {
    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    g.window = undefined;
    try {
      assert.doesNotThrow(() => {
        dispatchHudExclusiveExpand('time-series');
      });
    } finally {
      g.window = prevWindow;
    }
  });
});

describe('useHudExclusiveExpand', () => {
  it('invokes the latest callback when a valid exclusive-expand event is dispatched', async () => {
    await withDom(async ({ mount }) => {
      const firstCalls: HudExclusiveExpandSource[] = [];
      const secondCalls: HudExclusiveExpandSource[] = [];

      await mount(
        React.createElement(ListenerProbe, {
          onSource: (source) => {
            firstCalls.push(source);
          },
        }),
      );

      dispatchHudExclusiveExpand('gis-agent');
      assert.deepEqual(firstCalls, ['gis-agent']);
      assert.deepEqual(secondCalls, []);

      // Re-render with a new callback reference; ref should track latest handler
      await mount(
        React.createElement(ListenerProbe, {
          onSource: (source) => {
            secondCalls.push(source);
          },
        }),
      );

      dispatchHudExclusiveExpand('map-legend');
      assert.deepEqual(firstCalls, ['gis-agent']);
      assert.deepEqual(secondCalls, ['map-legend']);
    });
  });

  it('ignores events with missing, empty, whitespace, or non-string detail.source', async () => {
    await withDom(async ({ dom, mount }) => {
      const received: HudExclusiveExpandSource[] = [];

      await mount(
        React.createElement(ListenerProbe, {
          onSource: (source) => {
            received.push(source);
          },
        }),
      );

      dom.window.dispatchEvent(new dom.window.Event(HUD_EXCLUSIVE_EXPAND_EVENT));
      dom.window.dispatchEvent(new dom.window.CustomEvent(HUD_EXCLUSIVE_EXPAND_EVENT));
      dom.window.dispatchEvent(new dom.window.CustomEvent(HUD_EXCLUSIVE_EXPAND_EVENT, { detail: null }));
      dom.window.dispatchEvent(new dom.window.CustomEvent(HUD_EXCLUSIVE_EXPAND_EVENT, { detail: {} }));
      dom.window.dispatchEvent(new dom.window.CustomEvent(HUD_EXCLUSIVE_EXPAND_EVENT, { detail: { source: '' } }));
      dom.window.dispatchEvent(new dom.window.CustomEvent(HUD_EXCLUSIVE_EXPAND_EVENT, { detail: { source: '   ' } }));
      dom.window.dispatchEvent(new dom.window.CustomEvent(HUD_EXCLUSIVE_EXPAND_EVENT, { detail: { source: 42 } }));

      assert.deepEqual(received, []);

      // Valid event still works afterwards
      dispatchHudExclusiveExpand('draw-toolbar');
      assert.deepEqual(received, ['draw-toolbar']);
    });
  });

  it('respects enabled toggling and removes the listener when disabled', async () => {
    await withDom(async ({ mount }) => {
      const received: HudExclusiveExpandSource[] = [];
      const onSource = (source: HudExclusiveExpandSource) => {
        received.push(source);
      };

      await mount(React.createElement(ListenerProbe, { onSource, enabled: false }));
      dispatchHudExclusiveExpand('market-chat');
      assert.deepEqual(received, []);

      await mount(React.createElement(ListenerProbe, { onSource, enabled: true }));
      dispatchHudExclusiveExpand('market-chat');
      assert.deepEqual(received, ['market-chat']);

      await mount(React.createElement(ListenerProbe, { onSource, enabled: false }));
      dispatchHudExclusiveExpand('diagnostics-overlay');
      assert.deepEqual(received, ['market-chat']);
    });
  });

  it('removes the window event listener on unmount', async () => {
    await withDom(async ({ mount, unmount }) => {
      const received: HudExclusiveExpandSource[] = [];

      await mount(
        React.createElement(ListenerProbe, {
          onSource: (source) => {
            received.push(source);
          },
        }),
      );

      dispatchHudExclusiveExpand('map-controller');
      assert.deepEqual(received, ['map-controller']);

      await unmount();

      dispatchHudExclusiveExpand('fab-menu');
      assert.deepEqual(received, ['map-controller']);
    });
  });
});
