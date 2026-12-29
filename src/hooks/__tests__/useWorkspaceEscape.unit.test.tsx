/**
 * ============================================================
 * FILE: src/hooks/__tests__/useWorkspaceEscape.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying Escape key coordination between useWorkspaceEscape,
 *   overlayRegistryStore, and non-modal Radix drawers (NonModalDrawer,
 *   DrawerShell, ComparableSalesPanel).
 *
 * RESPONSIBILITIES:
 *   - Verify Radix onEscapeKeyDown fires before bubble-phase useWorkspaceEscape
 *     so Escape closes the active drawer once without double-firing a second layer
 *   - Verify onCloseAutoFocus restores focus to the trigger control after Escape
 *   - Verify overlayRegistryStore registers 'collaboration-panel' in MajorOverlayId
 *   - Verify closable ComparableSalesPanel wraps in NonModalDrawer (role="dialog")
 *     while non-closable ComparableSalesPanel stays an inline region
 *   - Verify DrawerShell restores focus on close via NonModalDrawer
 *
 * ARCHITECTURE ROLE:
 *   Accessibility & keyboard contract regression suite for /app/map drawers.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/hooks/useWorkspaceEscape, @/store/overlayRegistryStore
 *   - @/components/ui/Sheet, @/components/map/drawer/DrawerShell
 *   - @/components/valuation/ComparableSalesPanel
 *
 * DATA FLOW:
 *   Input: simulated Escape keyboard events and controlled drawer open states
 *   Output: assertions on overlayRegistryStore state, DOM roles, and document.activeElement
 * ============================================================
 */

import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { useWorkspaceEscape } from '../useWorkspaceEscape';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';

let CANONICAL_DRAWER_TABS: typeof import('@/components/map/drawer/DrawerTabBar').CANONICAL_DRAWER_TABS;
let NonModalDrawer: typeof import('@/components/ui/Sheet').NonModalDrawer;
let NonModalDrawerTitle: typeof import('@/components/ui/Sheet').NonModalDrawerTitle;
let DrawerShell: typeof import('@/components/map/drawer/DrawerShell').DrawerShell;
let ComparableSalesPanel: typeof import('@/components/valuation/ComparableSalesPanel').ComparableSalesPanel;

let dom: JSDOM;
let container: HTMLElement;
let root: Root;
const originalEventTarget = globalThis.EventTarget;

async function setupDom() {
  dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'https://capewise.test/app/map',
  });
  const g = globalThis as unknown as Record<string, unknown>;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.SVGElement = dom.window.SVGElement;
  g.MutationObserver = dom.window.MutationObserver;
  g.NodeFilter = dom.window.NodeFilter;
  g.getComputedStyle = dom.window.getComputedStyle;
  g.localStorage = dom.window.localStorage;
  container = dom.window.document.getElementById('root')!;
  const [{ createRoot }, tabBarMod, sheetMod, drawerShellMod, compSalesMod] = await Promise.all([
    import('react-dom/client'),
    import('@/components/map/drawer/DrawerTabBar'),
    import('@/components/ui/Sheet'),
    import('@/components/map/drawer/DrawerShell'),
    import('@/components/valuation/ComparableSalesPanel'),
  ]);
  CANONICAL_DRAWER_TABS = tabBarMod.CANONICAL_DRAWER_TABS;
  NonModalDrawer = sheetMod.NonModalDrawer;
  NonModalDrawerTitle = sheetMod.NonModalDrawerTitle;
  DrawerShell = drawerShellMod.DrawerShell;
  ComparableSalesPanel = compSalesMod.ComparableSalesPanel;
  root = createRoot(container);

  useOverlayRegistry.setState({
    activeMajorOverlay: 'none',
    activePrimaryTool: 'none',
    activeContextualTool: 'none',
    activeSearch: 'closed',
    showBuffer: false,
    isBufferPanelOpen: false,
    showSpatialBuilder: false,
    isLegendExpanded: false,
    isModalLocked: false,
  });
}

function teardownDom() {
  act(() => {
    root.unmount();
  });
  dom.window.close();
  globalThis.EventTarget = originalEventTarget;
}

describe('useWorkspaceEscape and non-modal Radix drawer coordination', () => {
  beforeEach(setupDom);
  afterEach(teardownDom);

  test('Escape closes active NonModalDrawer once without double-firing useWorkspaceEscape on underlying tools', async () => {
    let drawerCloseCalls = 0;

    function WorkspaceHarness() {
      useWorkspaceEscape(true);
      const activeMajorOverlay = useOverlayRegistry((s) => s.activeMajorOverlay);
      const setActiveMajorOverlay = useOverlayRegistry((s) => s.setActiveMajorOverlay);

      return (
        <div>
          <button
            type="button"
            data-testid="open-collab"
            onClick={() => setActiveMajorOverlay('collaboration-panel')}
          >
            Open Collaboration
          </button>
          <NonModalDrawer
            open={activeMajorOverlay === 'collaboration-panel'}
            onOpenChange={(open) => {
              if (!open) {
                drawerCloseCalls += 1;
                setActiveMajorOverlay('none');
              }
            }}
            data-testid="collab-drawer"
          >
            <NonModalDrawerTitle>Spatial Meet</NonModalDrawerTitle>
            <button type="button" onClick={() => setActiveMajorOverlay('none')}>
              Close
            </button>
          </NonModalDrawer>
        </div>
      );
    }

    await act(async () => {
      root.render(<WorkspaceHarness />);
    });

    // Activate a primary tool underneath (simulating active draw tool when drawer opens)
    useOverlayRegistry.getState().setActivePrimaryTool('draw');
    assert.equal(useOverlayRegistry.getState().activePrimaryTool, 'draw');

    const trigger = container.querySelector<HTMLButtonElement>('[data-testid="open-collab"]')!;
    await act(async () => {
      trigger.focus();
      trigger.click();
    });

    assert.equal(useOverlayRegistry.getState().activeMajorOverlay, 'collaboration-panel');
    assert.ok(container.querySelector('[data-testid="collab-drawer"]'));

    // First Escape: Radix handles it -> closes collaboration-panel ONLY, leaves draw tool intact
    await act(async () => {
      dom.window.document.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });

    assert.equal(drawerCloseCalls, 1, 'Radix must close the drawer once');
    assert.equal(useOverlayRegistry.getState().activeMajorOverlay, 'none');
    assert.equal(
      useOverlayRegistry.getState().activePrimaryTool,
      'draw',
      'useWorkspaceEscape must not double-fire and clear the underlying primary tool on the same Escape press'
    );
    assert.equal(
      dom.window.document.activeElement,
      trigger,
      'onCloseAutoFocus must restore focus to the opener button'
    );

    // Second Escape: no Radix drawer open -> useWorkspaceEscape handles it and clears draw tool
    await act(async () => {
      dom.window.document.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    assert.equal(
      useOverlayRegistry.getState().activePrimaryTool,
      'none',
      'Second Escape press must fall through to useWorkspaceEscape and clear activePrimaryTool'
    );
  });

  test('DrawerShell renders as a non-modal Radix dialog and restores focus on Escape', async () => {
    function DrawerShellHarness() {
      const [open, setOpen] = React.useState(false);
      return (
        <div>
          <button type="button" data-testid="parcel-trigger" onClick={() => setOpen(true)}>
            Inspect Erf 402
          </button>
          <DrawerShell
            isOpen={open}
            setIsOpen={setOpen}
            title="ERF 402"
            tabs={CANONICAL_DRAWER_TABS}
            activeTab="overview"
            onTabChange={() => {}}
          >
            <div>Overview Content</div>
          </DrawerShell>
        </div>
      );
    }

    await act(async () => {
      root.render(<DrawerShellHarness />);
    });

    const trigger = container.querySelector<HTMLButtonElement>('[data-testid="parcel-trigger"]')!;
    await act(async () => {
      trigger.focus();
      trigger.click();
    });

    const dialog = container.querySelector('[role="dialog"]');
    assert.ok(dialog, 'DrawerShell must render role="dialog"');
    assert.equal(dialog.getAttribute('aria-modal'), null, 'DrawerShell must be non-modal');

    await act(async () => {
      dom.window.document.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });

    assert.equal(container.querySelector('[role="dialog"]'), null);
    assert.equal(
      dom.window.document.activeElement,
      trigger,
      'DrawerShell must restore focus to trigger on close'
    );
  });

  test('ComparableSalesPanel uses NonModalDrawer only when onClose is provided and keeps inline mode unchanged', async () => {
    // 1. Inline mode (no onClose — ParcelDetailPage)
    await act(async () => {
      root.render(
        <ComparableSalesPanel
          parcelId="erf-1"
          erfNumber="101"
          parcelCoordinates={[18.42, -33.92]}
          sampleSales={[]}
        />
      );
    });
    assert.equal(container.querySelector('[role="dialog"]'), null, 'Inline ComparableSalesPanel must not render role="dialog"');
    assert.ok(container.querySelector('[role="region"]'), 'Inline ComparableSalesPanel must keep role="region"');

    // 2. Closable mode (onClose provided)
    let closed = false;
    function ClosableHarness() {
      const [open, setOpen] = React.useState(false);
      return (
        <div>
          <button type="button" data-testid="cma-trigger" onClick={() => setOpen(true)}>
            Open CMA
          </button>
          <ComparableSalesPanel
            isOpen={open}
            parcelId="erf-1"
            erfNumber="101"
            parcelCoordinates={[18.42, -33.92]}
            sampleSales={[]}
            onClose={() => {
              closed = true;
              setOpen(false);
            }}
          />
        </div>
      );
    }

    await act(async () => {
      root.render(<ClosableHarness />);
    });

    const trigger = container.querySelector<HTMLButtonElement>('[data-testid="cma-trigger"]')!;
    await act(async () => {
      trigger.focus();
      trigger.click();
    });

    const dialog = container.querySelector('[role="dialog"]');
    assert.ok(dialog, 'Closable ComparableSalesPanel must render role="dialog"');
    assert.equal(dialog.getAttribute('aria-modal'), null, 'Closable ComparableSalesPanel must be non-modal');

    await act(async () => {
      dom.window.document.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 15));
    });

    assert.equal(closed, true, 'Escape must invoke onClose on closable ComparableSalesPanel');
    assert.equal(dom.window.document.activeElement, trigger, 'Focus must restore to CMA trigger');
  });
});
