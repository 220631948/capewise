/**
 * ============================================================
 * FILE: src/components/ui/__tests__/Tabs.keyboard.unit.test.tsx
 * PURPOSE:
 *   Verify WAI-ARIA Tabs keyboard navigation, roving tabindex, manual
 *   activation, vertical orientation, and ARIA tab/tabpanel linkages on the
 *   shared Radix UI Tabs primitive and DrawerShell/DrawerTabBar.
 *
 * HARNESS: jsdom + createRoot + act (mirrored from MapLegend.unit.test.ts).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act, useState } from 'react';
import { JSDOM } from 'jsdom';
import type { CanonicalDrawerTab, DrawerTab } from '@/components/map/drawer/types';

type TabsModule = typeof import('../Tabs');
type DrawerShellModule = typeof import('@/components/map/drawer/DrawerShell');

const TEST_DRAWER_TABS: DrawerTab[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'planning', label: 'Planning' },
  { id: 'valuation', label: 'Valuation' },
  { id: 'environment', label: 'Environment' },
  { id: 'zoning', label: 'Zoning' },
  { id: 'deals', label: 'Deals' },
];

interface DomContext {
  dom: JSDOM;
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
  pressKey: (target: Element, key: string) => Promise<void>;
  TabsMod: TabsModule;
  DrawerShellMod: DrawerShellModule;
}

async function withTabsDom(fn: (ctx: DomContext) => Promise<void> | void): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
    pretendToBeVisual: true,
  });

  const globalsToPatch = [
    'window',
    'document',
    'HTMLElement',
    'Element',
    'Node',
    'Event',
    'KeyboardEvent',
    'MouseEvent',
    'FocusEvent',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of globalsToPatch) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
    (globalThis as Record<string, unknown>)[key] = (
      dom.window as unknown as Record<string, unknown>
    )[key];
  }
  const origGetComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  (globalThis as Record<string, unknown>).getComputedStyle = (
    elt: Element,
    pseudoElt?: string | null
  ) => {
    const style = origGetComputedStyle(elt, pseudoElt);
    return new Proxy(style, {
      get(target, prop, receiver) {
        if (prop === 'animationName') {
          const val = Reflect.get(target, prop, target);
          return val || 'none';
        }
        const val = Reflect.get(target, prop, receiver);
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
  };
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const TabsMod = await import('../Tabs');
  const DrawerShellMod = await import('@/components/map/drawer/DrawerShell');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  const pressKey = async (target: Element, key: string) => {
    await act(async () => {
      target.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', {
          key,
          bubbles: true,
          cancelable: true,
        })
      );
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
  };

  try {
    await fn({ dom, container, mount, pressKey, TabsMod, DrawerShellMod });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of globalsToPatch) {
      (globalThis as Record<string, unknown>)[key] = saved.get(key);
    }
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('Shared Tabs primitive keyboard & ARIA contracts', () => {
  it('supports ArrowRight, ArrowLeft, Home, End with roving tabindex and valid ARIA linkage', async () => {
    await withTabsDom(async ({ dom, container, mount, pressKey, TabsMod }) => {
      const { Tabs, TabsList, TabsTrigger, TabsContent } = TabsMod;
      const changes: string[] = [];

      function Harness() {
        const [value, setValue] = useState('alpha');
        return (
          <Tabs
            value={value}
            onValueChange={(next) => {
              changes.push(next);
              setValue(next);
            }}
          >
            <TabsList variant="underline" aria-label="Sample sections">
              <TabsTrigger variant="underline" value="alpha">
                Alpha
              </TabsTrigger>
              <TabsTrigger variant="underline" value="beta">
                Beta
              </TabsTrigger>
              <TabsTrigger variant="underline" value="gamma">
                Gamma
              </TabsTrigger>
            </TabsList>
            <TabsContent value="alpha">Alpha Panel</TabsContent>
            <TabsContent value="beta">Beta Panel</TabsContent>
            <TabsContent value="gamma">Gamma Panel</TabsContent>
          </Tabs>
        );
      }

      await mount(<Harness />);

      const tablist = container.querySelector('[role="tablist"]') as HTMLElement;
      assert.ok(tablist, 'tablist must exist');
      assert.equal(tablist.getAttribute('aria-label'), 'Sample sections');

      const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
      assert.equal(tabs.length, 3);
      assert.equal(tabs[0].getAttribute('aria-selected'), 'true');

      // Verify aria-controls points to the rendered role="tabpanel"
      const initialPanelId = tabs[0].getAttribute('aria-controls');
      assert.ok(initialPanelId, 'active tab must expose aria-controls');
      const initialPanel = dom.window.document.getElementById(initialPanelId!);
      assert.ok(initialPanel, 'aria-controls must resolve to a mounted tabpanel');
      assert.equal(initialPanel!.getAttribute('role'), 'tabpanel');
      assert.equal(initialPanel!.getAttribute('aria-labelledby'), tabs[0].id);
      assert.match(initialPanel!.textContent ?? '', /Alpha Panel/);

      // Focus first tab -> establishes roving tabindex (0 on active, -1 on siblings)
      await act(async () => {
        tabs[0].focus();
      });
      assert.equal(tabs[0].getAttribute('tabindex'), '0');
      assert.equal(tabs[1].getAttribute('tabindex'), '-1');
      assert.equal(tabs[2].getAttribute('tabindex'), '-1');

      // Press ArrowRight -> activates Beta and moves roving tabindex
      await pressKey(tabs[0], 'ArrowRight');
      assert.equal(dom.window.document.activeElement, tabs[1]);
      assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
      assert.equal(tabs[1].getAttribute('tabindex'), '0');
      assert.equal(tabs[0].getAttribute('tabindex'), '-1');

      // Press End -> jumps to Gamma
      await pressKey(tabs[1], 'End');
      assert.equal(dom.window.document.activeElement, tabs[2]);
      assert.equal(tabs[2].getAttribute('aria-selected'), 'true');
      assert.match(container.textContent ?? '', /Gamma Panel/);

      // Press Home -> jumps back to Alpha
      await pressKey(tabs[2], 'Home');
      assert.equal(dom.window.document.activeElement, tabs[0]);
      assert.equal(tabs[0].getAttribute('aria-selected'), 'true');

      // Press ArrowLeft from first tab -> wraps to Gamma
      await pressKey(tabs[0], 'ArrowLeft');
      assert.equal(dom.window.document.activeElement, tabs[2]);
      assert.equal(tabs[2].getAttribute('aria-selected'), 'true');

      assert.deepEqual(changes, ['beta', 'gamma', 'alpha', 'gamma']);
    });
  });

  it('supports manual activation mode without switching tabs on arrow navigation until Enter', async () => {
    await withTabsDom(async ({ dom, container, mount, pressKey, TabsMod }) => {
      const { Tabs, TabsList, TabsTrigger, TabsContent } = TabsMod;
      const activations: string[] = [];

      function ManualHarness() {
        const [value, setValue] = useState('overview');
        return (
          <Tabs
            value={value}
            activationMode="manual"
            onValueChange={(next) => {
              activations.push(next);
              setValue(next);
            }}
          >
            <TabsList variant="segmented" aria-label="Manual tabs">
              <TabsTrigger variant="segmented" value="overview">
                Overview
              </TabsTrigger>
              <TabsTrigger variant="segmented" value="bigquery">
                BigQuery
              </TabsTrigger>
            </TabsList>
            <TabsContent value="overview">Overview Content</TabsContent>
            <TabsContent value="bigquery">BigQuery Content</TabsContent>
          </Tabs>
        );
      }

      await mount(<ManualHarness />);

      const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
      await act(async () => {
        tabs[0].focus();
      });

      // ArrowRight moves focus to BigQuery tab without activating it
      await pressKey(tabs[0], 'ArrowRight');
      assert.equal(dom.window.document.activeElement, tabs[1]);
      assert.equal(tabs[0].getAttribute('aria-selected'), 'true');
      assert.equal(tabs[1].getAttribute('aria-selected'), 'false');
      assert.deepEqual(activations, []);

      // Pressing Enter activates the focused tab
      await pressKey(tabs[1], 'Enter');
      assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
      assert.deepEqual(activations, ['bigquery']);
    });
  });

  it('supports vertical orientation with ArrowDown and ArrowUp', async () => {
    await withTabsDom(async ({ dom, container, mount, pressKey, TabsMod }) => {
      const { Tabs, TabsList, TabsTrigger, TabsContent } = TabsMod;
      await mount(
        <Tabs defaultValue="profile" orientation="vertical">
          <TabsList aria-label="Settings sections" className="flex-col">
            <TabsTrigger value="profile">Profile</TabsTrigger>
            <TabsTrigger value="team">Team</TabsTrigger>
          </TabsList>
          <TabsContent value="profile">Profile Panel</TabsContent>
          <TabsContent value="team">Team Panel</TabsContent>
        </Tabs>
      );

      const tablist = container.querySelector('[role="tablist"]') as HTMLElement;
      assert.equal(tablist.getAttribute('aria-orientation'), 'vertical');

      const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
      await act(async () => {
        tabs[0].focus();
      });

      await pressKey(tabs[0], 'ArrowDown');
      assert.equal(dom.window.document.activeElement, tabs[1]);
      assert.equal(tabs[1].getAttribute('aria-selected'), 'true');

      await pressKey(tabs[1], 'ArrowUp');
      assert.equal(dom.window.document.activeElement, tabs[0]);
      assert.equal(tabs[0].getAttribute('aria-selected'), 'true');
    });
  });
});

describe('DrawerShell + DrawerTabBar Radix Tabs integration', () => {
  it('navigates all parcel drawer tabs via ArrowRight, ArrowLeft, Home, End without tabIndex={0} on tablist', async () => {
    await withTabsDom(async ({ dom, container, mount, pressKey, TabsMod, DrawerShellMod }) => {
      const { TabsContent } = TabsMod;
      const { DrawerShell } = DrawerShellMod;
      const visited: CanonicalDrawerTab[] = [];

      function DrawerHarness() {
        const [activeTab, setActiveTab] = useState<CanonicalDrawerTab>('overview');
        return (
          <DrawerShell
            isOpen={true}
            setIsOpen={() => {}}
            title="Erf 1234"
            tabs={TEST_DRAWER_TABS}
            activeTab={activeTab}
            onTabChange={(next) => {
              visited.push(next);
              setActiveTab(next);
            }}
          >
            <TabsContent value="overview">Overview Body</TabsContent>
            <TabsContent value="planning">Planning Body</TabsContent>
            <TabsContent value="valuation">Valuation Body</TabsContent>
            <TabsContent value="environment">Environment Body</TabsContent>
            <TabsContent value="zoning">Zoning Body</TabsContent>
            <TabsContent value="deals">Deals Body</TabsContent>
          </DrawerShell>
        );
      }

      await mount(<DrawerHarness />);

      const tablist = container.querySelector('[role="tablist"]') as HTMLElement;
      assert.ok(tablist, 'DrawerTabBar must render role="tablist"');
      assert.equal(tablist.getAttribute('aria-label'), 'Parcel detail categories');

      const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
      assert.equal(tabs.length, 6);
      assert.ok(
        tabs[0].className.includes('min-h-[44px]'),
        'Tab trigger must preserve 44px touch target'
      );
      assert.ok(
        tabs[0].className.includes('focus-visible:ring-2'),
        'Tab trigger must preserve focus-visible ring'
      );

      // Focus Overview -> establishes roving tabindex (0 on active, -1 on siblings)
      await act(async () => {
        tabs[0].focus();
      });
      assert.equal(tabs[0].getAttribute('tabindex'), '0');
      assert.equal(tabs[1].getAttribute('tabindex'), '-1');
      await pressKey(tabs[0], 'ArrowRight');
      assert.equal(dom.window.document.activeElement, tabs[1]);
      assert.equal(tabs[1].getAttribute('aria-selected'), 'true');
      assert.match(container.textContent ?? '', /Planning Body/);

      // Jump to End (Deals)
      await pressKey(tabs[1], 'End');
      assert.equal(dom.window.document.activeElement, tabs[5]);
      assert.equal(tabs[5].getAttribute('aria-selected'), 'true');
      assert.match(container.textContent ?? '', /Deals Body/);

      // Step left to Zoning
      await pressKey(tabs[5], 'ArrowLeft');
      assert.equal(dom.window.document.activeElement, tabs[4]);
      assert.equal(tabs[4].getAttribute('aria-selected'), 'true');
      assert.match(container.textContent ?? '', /Zoning Body/);

      // Jump to Home (Overview)
      await pressKey(tabs[4], 'Home');
      assert.equal(dom.window.document.activeElement, tabs[0]);
      assert.equal(tabs[0].getAttribute('aria-selected'), 'true');
      assert.match(container.textContent ?? '', /Overview Body/);

      // Verify active tab's aria-controls resolves to a rendered tabpanel
      const controlsId = tabs[0].getAttribute('aria-controls');
      assert.ok(controlsId);
      const panel = dom.window.document.getElementById(controlsId!);
      assert.ok(panel);
      assert.equal(panel!.getAttribute('role'), 'tabpanel');

      assert.deepEqual(visited, ['planning', 'deals', 'zoning', 'overview']);
    });
  });
});
