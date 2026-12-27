/**
 * ============================================================
 * FILE: src/hooks/__tests__/useTablistNavigation.test.ts
 * PURPOSE:
 *   Unit test suite for useTablistNavigation hook verifying WAI-ARIA
 *   Tabs Pattern semantics, roving tabIndex, ArrowLeft/ArrowRight
 *   wrap-around navigation, Home/End jumps, DOM focus transfer, and
 *   sharedPanel vs per-tab panel ID wiring.
 *
 * RESPONSIBILITIES:
 *   - Verify initial role, id, aria-selected, aria-controls, tabIndex,
 *     role="tabpanel", and aria-labelledby attributes
 *   - Verify ArrowRight and ArrowLeft wrap-around selection and .focus()
 *   - Verify Home and End keys jump to first and last tabs with focus transfer
 *   - Verify click activation and non-navigation key pass-through
 *   - Verify sharedPanel mode links all tabs to one panel ID
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite executing via Node test runner / tsx + jsdom.
 *
 * KEY ELEMENTS:
 *   - withDom() jsdom + createRoot + act test harness
 *   - TablistHarness React component exercising useTablistNavigation
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - jsdom
 *   - react, react-dom/client
 *   - ../useTablistNavigation
 *
 * DATA FLOW:
 *   Input: Keyboard and click DOM events on rendered tab buttons
 *   Output: Assertions on ARIA attributes, selection state, and document.activeElement
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial creation alongside src/hooks/useTablistNavigation.ts.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useTablistNavigation.test.ts`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act, useState } from 'react';
import { JSDOM } from 'jsdom';
import { useTablistNavigation } from '../useTablistNavigation';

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
    KeyboardEvent: g.KeyboardEvent,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.KeyboardEvent = dom.window.KeyboardEvent;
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
    g.KeyboardEvent = prev.KeyboardEvent;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
  }
}

const SAMPLE_TABS = ['alpha', 'beta', 'gamma'] as const;
type SampleTab = (typeof SAMPLE_TABS)[number];

interface HarnessProps {
  initialTab?: SampleTab;
  idPrefix?: string;
  sharedPanel?: boolean;
}

function TablistHarness({
  initialTab = 'alpha',
  idPrefix = 'demo',
  sharedPanel = false,
}: HarnessProps): React.ReactElement {
  const [activeTab, setActiveTab] = useState<SampleTab>(initialTab);
  const { getTabProps, getPanelProps } = useTablistNavigation<SampleTab>({
    tabs: SAMPLE_TABS,
    activeTab,
    onSelect: setActiveTab,
    idPrefix,
    sharedPanel,
  });

  return React.createElement(
    'div',
    null,
    React.createElement(
      'div',
      { role: 'tablist', 'aria-label': 'Sample tabs' },
      ...SAMPLE_TABS.map((tab) =>
        React.createElement('button', { key: tab, ...getTabProps(tab) }, `Tab ${tab}`)
      )
    ),
    React.createElement(
      'div',
      { ...getPanelProps() },
      `Panel content for ${activeTab}`
    )
  );
}

function getTabButtons(doc: Document): HTMLButtonElement[] {
  return Array.from(doc.querySelectorAll('[role="tab"]')) as HTMLButtonElement[];
}

function getTabPanel(doc: Document): HTMLElement | null {
  return doc.querySelector('[role="tabpanel"]') as HTMLElement | null;
}

describe('useTablistNavigation', () => {
  it('wires roving tabIndex, ARIA roles, aria-selected, aria-controls, and aria-labelledby', async () => {
    await withDom(async ({ dom, mount }) => {
      await mount(React.createElement(TablistHarness));

      const tabs = getTabButtons(dom.window.document);
      assert.equal(tabs.length, 3);

      assert.equal(tabs[0].id, 'demo-tab-alpha');
      assert.equal(tabs[0].getAttribute('type'), 'button');
      assert.equal(tabs[0].getAttribute('aria-selected'), 'true');
      assert.equal(tabs[0].getAttribute('aria-controls'), 'demo-panel-alpha');
      assert.equal(tabs[0].tabIndex, 0);

      assert.equal(tabs[1].id, 'demo-tab-beta');
      assert.equal(tabs[1].getAttribute('aria-selected'), 'false');
      assert.equal(tabs[1].getAttribute('aria-controls'), 'demo-panel-beta');
      assert.equal(tabs[1].tabIndex, -1);

      assert.equal(tabs[2].id, 'demo-tab-gamma');
      assert.equal(tabs[2].getAttribute('aria-selected'), 'false');
      assert.equal(tabs[2].getAttribute('aria-controls'), 'demo-panel-gamma');
      assert.equal(tabs[2].tabIndex, -1);

      const panel = getTabPanel(dom.window.document);
      assert.ok(panel, 'expected a role="tabpanel" element');
      assert.equal(panel.id, 'demo-panel-alpha');
      assert.equal(panel.getAttribute('aria-labelledby'), 'demo-tab-alpha');
    });
  });

  it('moves selection, roving tabIndex, and DOM focus with ArrowRight and wraps from last to first', async () => {
    await withDom(async ({ dom, mount }) => {
      await mount(React.createElement(TablistHarness));

      const tabs = getTabButtons(dom.window.document);
      tabs[0].focus();
      assert.equal(dom.window.document.activeElement, tabs[0]);

      await act(async () => {
        tabs[0].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      });
      assert.equal(dom.window.document.activeElement, tabs[1]);
      assert.equal(tabs[0].tabIndex, -1);
      assert.equal(tabs[1].tabIndex, 0);
      assert.equal(tabs[1].getAttribute('aria-selected'), 'true');

      await act(async () => {
        tabs[1].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      });
      assert.equal(dom.window.document.activeElement, tabs[2]);
      assert.equal(tabs[2].tabIndex, 0);
      assert.equal(tabs[2].getAttribute('aria-selected'), 'true');

      // Wrap around from last tab to first tab
      await act(async () => {
        tabs[2].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      });
      assert.equal(dom.window.document.activeElement, tabs[0]);
      assert.equal(tabs[0].tabIndex, 0);
      assert.equal(tabs[0].getAttribute('aria-selected'), 'true');
    });
  });

  it('moves selection and DOM focus backwards with ArrowLeft and wraps from first to last', async () => {
    await withDom(async ({ dom, mount }) => {
      await mount(React.createElement(TablistHarness));

      const tabs = getTabButtons(dom.window.document);
      tabs[0].focus();

      // Wrap around from first tab to last tab
      await act(async () => {
        tabs[0].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
      });
      assert.equal(dom.window.document.activeElement, tabs[2]);
      assert.equal(tabs[2].tabIndex, 0);
      assert.equal(tabs[2].getAttribute('aria-selected'), 'true');

      const panel = getTabPanel(dom.window.document)!;
      assert.equal(panel.id, 'demo-panel-gamma');
      assert.equal(panel.getAttribute('aria-labelledby'), 'demo-tab-gamma');

      await act(async () => {
        tabs[2].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
      });
      assert.equal(dom.window.document.activeElement, tabs[1]);
      assert.equal(tabs[1].tabIndex, 0);
      assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
    });
  });

  it('jumps to first and last tabs with Home and End keys and transfers focus', async () => {
    await withDom(async ({ dom, mount }) => {
      await mount(React.createElement(TablistHarness, { initialTab: 'beta' }));

      const tabs = getTabButtons(dom.window.document);
      tabs[1].focus();

      await act(async () => {
        tabs[1].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
      });
      assert.equal(dom.window.document.activeElement, tabs[2]);
      assert.equal(tabs[2].tabIndex, 0);
      assert.equal(tabs[2].getAttribute('aria-selected'), 'true');

      await act(async () => {
        tabs[2].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
      });
      assert.equal(dom.window.document.activeElement, tabs[0]);
      assert.equal(tabs[0].tabIndex, 0);
      assert.equal(tabs[0].getAttribute('aria-selected'), 'true');
    });
  });

  it('activates tab on click and ignores unrelated keys without calling preventDefault', async () => {
    await withDom(async ({ dom, mount }) => {
      await mount(React.createElement(TablistHarness));

      const tabs = getTabButtons(dom.window.document);
      await act(async () => {
        tabs[2].click();
      });
      assert.equal(tabs[2].getAttribute('aria-selected'), 'true');
      assert.equal(tabs[2].tabIndex, 0);

      const tabEvent = new dom.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
      await act(async () => {
        tabs[2].dispatchEvent(tabEvent);
      });
      assert.equal(tabEvent.defaultPrevented, false);
      assert.equal(tabs[2].getAttribute('aria-selected'), 'true');
    });
  });

  it('supports sharedPanel mode where all tabs control a single mounted panel ID', async () => {
    await withDom(async ({ dom, mount }) => {
      await mount(React.createElement(TablistHarness, { idPrefix: 'shared', sharedPanel: true }));

      const tabs = getTabButtons(dom.window.document);
      const panel = getTabPanel(dom.window.document)!;

      assert.equal(panel.id, 'shared-panel');
      assert.equal(panel.getAttribute('aria-labelledby'), 'shared-tab-alpha');
      for (const tab of tabs) {
        assert.equal(tab.getAttribute('aria-controls'), 'shared-panel');
      }

      await act(async () => {
        tabs[0].dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
      });
      assert.equal(panel.id, 'shared-panel');
      assert.equal(panel.getAttribute('aria-labelledby'), 'shared-tab-beta');
    });
  });
});
