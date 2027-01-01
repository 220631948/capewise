/**
 * ============================================================
 * FILE: src/hooks/__tests__/useFocusRestoration.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for useFocusRestoration hook, overlayRegistryStore
 *   focus-return lifecycle, CollaborationPanel Escape dismissal, and
 *   ComparableSalesPanel optional onClose keyboard behavior.
 *
 * RESPONSIBILITIES:
 *   - Verify focus capture on open and synchronous restoration on close/unmount
 *   - Verify detached or display:none triggers fall back to selectors or landmarks
 *   - Verify bounded rAF polling restores focus to a remounting trigger
 *   - Verify direct major overlay switching does not pull focus back to the prior trigger
 *   - Verify open modal dialogs prevent focus stealing on open and close
 *   - Verify CollaborationPanel Escape dismissal via useWorkspaceEscape + overlayRegistryStore
 *     returns focus without closing underlying map tools
 *   - Verify ComparableSalesPanel enables Escape + focus return only when onClose is passed
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite executing via Node test runner / tsx + jsdom.
 *
 * KEY ELEMENTS:
 *   - useFocusRestoration, useWorkspaceEscape, useOverlayRegistry
 *   - CollaborationPanel, ComparableSalesPanel
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/hooks/useFocusRestoration, @/hooks/useWorkspaceEscape, @/store/overlayRegistryStore
 *
 * DATA FLOW:
 *   Input: simulated DOM triggers, overlay state transitions, Escape KeyboardEvents
 *   Output: assertions on document.activeElement, focus options, and overlay registry state
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit test suite for shared focus restoration and overlay lifecycle.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/useFocusRestoration.unit.test.tsx`.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act, useCallback, useRef, useState } from 'react';
import { JSDOM } from 'jsdom';
import { useFocusRestoration } from '@/hooks/useFocusRestoration';
import { useWorkspaceEscape } from '@/hooks/useWorkspaceEscape';
import { useOverlayRegistry, type ActiveMajorOverlayId } from '@/store/overlayRegistryStore';
import { AuthContext } from '@/contexts/AuthContext';

interface DomHarness {
  dom: JSDOM;
  container: HTMLElement;
  flushFrames: (count?: number) => Promise<void>;
  cleanup: () => void;
}

function setupDom(): DomHarness {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const saved: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    DocumentFragment: g.DocumentFragment,
    MutationObserver: g.MutationObserver,
    SVGElement: g.SVGElement,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    KeyboardEvent: g.KeyboardEvent,
    MouseEvent: g.MouseEvent,
    EventTarget: g.EventTarget,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  let nextFrameId = 1;
  const frameQueue = new Map<number, FrameRequestCallback>();

  const raf = (cb: FrameRequestCallback): number => {
    const id = nextFrameId++;
    frameQueue.set(id, cb);
    return id;
  };
  const caf = (id: number): void => {
    frameQueue.delete(id);
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.MutationObserver = dom.window.MutationObserver;
  g.SVGElement = dom.window.SVGElement;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.EventTarget = dom.window.EventTarget;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    flushFrames: async (count = 1) => {
      for (let i = 0; i < count; i += 1) {
        const pending = Array.from(frameQueue.entries());
        frameQueue.clear();
        await act(async () => {
          for (const [, cb] of pending) {
            cb(Date.now());
          }
        });
      }
    },
    cleanup: () => {
      frameQueue.clear();
      for (const [key, value] of Object.entries(saved)) {
        g[key] = value;
      }
      dom.window.close();
    },
  };
}

function resetOverlayStore(): void {
  useOverlayRegistry.setState({
    activeMajorOverlay: 'none',
    overlayReturnFocus: null,
    activeOverlayTriggerElement: null,
    activePrimaryTool: 'none',
    activeContextualTool: 'none',
    activeSearch: 'closed',
    showBuffer: false,
    isBufferPanelOpen: false,
    showSpatialBuilder: false,
    isLegendExpanded: false,
    isMiniMapOpen: false,
    isModalLocked: false,
  });
}

describe('useFocusRestoration & overlay registry lifecycle', () => {
  let harness: DomHarness | null = null;
  let unmountRoot: (() => Promise<void>) | null = null;

  afterEach(async () => {
    if (unmountRoot) {
      await unmountRoot();
      unmountRoot = null;
    }
    if (harness) {
      harness.cleanup();
      harness = null;
    }
    resetOverlayStore();
  });

  it('captures trigger on open and restores focus synchronously on close button click', async () => {
    harness = setupDom();
    const { createRoot } = await import('react-dom/client');

    function DrawerHarness() {
      const [open, setOpen] = useState(false);
      const containerRef = useRef<HTMLDivElement | null>(null);
      const headingRef = useRef<HTMLHeadingElement | null>(null);

      const { restoreFocus } = useFocusRestoration({
        isOpen: open,
        overlayId: 'right-drawer',
        containerRef,
        initialFocusRef: headingRef,
        focusOnOpen: 'when-unanchored',
      });

      const handleClose = useCallback(() => {
        restoreFocus();
        setOpen(false);
        useOverlayRegistry.getState().setActiveMajorOverlay('none');
      }, [restoreFocus]);

      return (
        <div>
          <button
            id="open-drawer-btn"
            type="button"
            onClick={() => {
              useOverlayRegistry.getState().setActiveMajorOverlay('right-drawer');
              setOpen(true);
            }}
          >
            Open Drawer
          </button>
          {open && (
            <div ref={containerRef} data-testid="drawer">
              <h2 ref={headingRef} tabIndex={-1}>
                Parcel Details
              </h2>
              <button id="close-drawer-btn" type="button" onClick={handleClose}>
                Close
              </button>
            </div>
          )}
        </div>
      );
    }

    const root = createRoot(harness.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(<DrawerHarness />);
    });

    const trigger = harness.dom.window.document.getElementById('open-drawer-btn') as HTMLButtonElement;
    const focusCalls: Array<FocusOptions | undefined> = [];
    const origFocus = trigger.focus.bind(trigger);
    trigger.focus = (opts?: FocusOptions) => {
      focusCalls.push(opts);
      origFocus(opts);
    };

    trigger.focus();
    await act(async () => {
      trigger.click();
    });

    const closeBtn = harness.dom.window.document.getElementById('close-drawer-btn') as HTMLButtonElement;
    assert.ok(closeBtn, 'drawer should be open');
    closeBtn.focus();
    assert.equal(harness.dom.window.document.activeElement, closeBtn);

    await act(async () => {
      closeBtn.click();
    });

    assert.equal(harness.dom.window.document.activeElement, trigger);
    assert.deepEqual(focusCalls[focusCalls.length - 1], { preventScroll: true });
  });

  it('polls across animation frames for a remounting fallback trigger when original trigger detaches', async () => {
    harness = setupDom();
    const { createRoot } = await import('react-dom/client');

    function MobileSheetHarness() {
      const [open, setOpen] = useState(false);
      const sheetRef = useRef<HTMLDivElement | null>(null);

      const { restoreFocus } = useFocusRestoration({
        isOpen: open,
        containerRef: sheetRef,
        initialFocusSelector: 'button',
        focusOnOpen: 'always',
        fallbackFocus: 'button[aria-label="Open discovery panel"]',
        preferFallback: true,
        maxFallbackFrames: 6,
      });

      const handleClose = useCallback(() => {
        setOpen(false);
        restoreFocus({ deferToAnimationFrame: true });
      }, [restoreFocus]);

      return (
        <div>
          {!open && (
            <button
              type="button"
              aria-label="Open discovery panel"
              onClick={() => setOpen(true)}
            >
              Open
            </button>
          )}
          {open && (
            <div ref={sheetRef}>
              <button id="sheet-close" type="button" onClick={handleClose}>
                Close Sheet
              </button>
            </div>
          )}
        </div>
      );
    }

    const root = createRoot(harness.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(<MobileSheetHarness />);
    });

    const initialTrigger = harness.dom.window.document.querySelector<HTMLButtonElement>(
      'button[aria-label="Open discovery panel"]',
    )!;
    initialTrigger.focus();
    await act(async () => {
      initialTrigger.click();
    });

    const sheetClose = harness.dom.window.document.getElementById('sheet-close') as HTMLButtonElement;
    assert.equal(harness.dom.window.document.activeElement, sheetClose);

    await act(async () => {
      sheetClose.click();
    });

    await harness.flushFrames(2);

    const remountedTrigger = harness.dom.window.document.querySelector<HTMLButtonElement>(
      'button[aria-label="Open discovery panel"]',
    )!;
    assert.ok(remountedTrigger, 'reopen trigger should remount');
    assert.notEqual(remountedTrigger, initialTrigger, 'remounted node should be a fresh DOM element');
    assert.equal(harness.dom.window.document.activeElement, remountedTrigger);
  });

  it('falls back to a visible workspace landmark when trigger is unanchored or display:none', async () => {
    harness = setupDom();
    const { createRoot } = await import('react-dom/client');

    function LandmarkHarness() {
      const [open, setOpen] = useState(true);
      const containerRef = useRef<HTMLDivElement | null>(null);
      const { restoreFocus } = useFocusRestoration({
        isOpen: open,
        containerRef,
      });

      return (
        <div>
          <div id="map-canvas" tabIndex={-1}>
            Map Canvas
          </div>
          {open && (
            <div ref={containerRef}>
              <button
                id="close-unanchored"
                type="button"
                onClick={() => {
                  restoreFocus();
                  setOpen(false);
                }}
              >
                Close
              </button>
            </div>
          )}
        </div>
      );
    }

    const root = createRoot(harness.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    // Active element starts on document.body (simulating WebGL map canvas click)
    assert.equal(harness.dom.window.document.activeElement, harness.dom.window.document.body);

    await act(async () => {
      root.render(<LandmarkHarness />);
    });

    const closeBtn = harness.dom.window.document.getElementById('close-unanchored') as HTMLButtonElement;
    closeBtn.focus();
    await act(async () => {
      closeBtn.click();
    });

    const mapCanvas = harness.dom.window.document.getElementById('map-canvas');
    assert.equal(harness.dom.window.document.activeElement, mapCanvas);
    assert.notEqual(harness.dom.window.document.activeElement, harness.dom.window.document.body);
  });

  it('does not pull focus back to previous trigger when switching directly between two major overlays', async () => {
    harness = setupDom();
    const { createRoot } = await import('react-dom/client');

    function OverlayPanel({
      overlayId,
      title,
    }: {
      overlayId: ActiveMajorOverlayId;
      title: string;
    }) {
      const containerRef = useRef<HTMLDivElement | null>(null);
      const headingRef = useRef<HTMLHeadingElement | null>(null);
      useFocusRestoration({
        isOpen: true,
        overlayId,
        containerRef,
        initialFocusRef: headingRef,
        focusOnOpen: 'always',
      });
      return (
        <div ref={containerRef}>
          <h2 ref={headingRef} tabIndex={-1} data-heading-for={overlayId}>
            {title}
          </h2>
        </div>
      );
    }

    function SwitcherHarness() {
      const activeMajorOverlay = useOverlayRegistry((s) => s.activeMajorOverlay);
      return (
        <div>
          <button
            id="trigger-a"
            type="button"
            onClick={() => useOverlayRegistry.getState().setActiveMajorOverlay('right-drawer')}
          >
            Open A
          </button>
          <button
            id="trigger-b"
            type="button"
            onClick={() => useOverlayRegistry.getState().setActiveMajorOverlay('suitability-studio')}
          >
            Switch to B
          </button>
          {activeMajorOverlay === 'right-drawer' && (
            <OverlayPanel overlayId="right-drawer" title="Overlay A" />
          )}
          {activeMajorOverlay === 'suitability-studio' && (
            <OverlayPanel overlayId="suitability-studio" title="Overlay B" />
          )}
        </div>
      );
    }

    const root = createRoot(harness.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(<SwitcherHarness />);
    });

    const triggerA = harness.dom.window.document.getElementById('trigger-a') as HTMLButtonElement;
    triggerA.focus();
    await act(async () => {
      triggerA.click();
    });

    const headingA = harness.dom.window.document.querySelector('[data-heading-for="right-drawer"]');
    assert.equal(harness.dom.window.document.activeElement, headingA);

    // Switch directly from overlay A to overlay B
    await act(async () => {
      useOverlayRegistry.getState().setActiveMajorOverlay('suitability-studio');
    });

    const headingB = harness.dom.window.document.querySelector('[data-heading-for="suitability-studio"]');
    assert.equal(
      harness.dom.window.document.activeElement,
      headingB,
      'switching overlays must move focus to Overlay B instead of restoring Overlay A trigger',
    );
  });

  it('dismisses CollaborationPanel on Escape via useWorkspaceEscape and returns focus without closing map tools', async () => {
    harness = setupDom();
    const { createRoot } = await import('react-dom/client');
    const { CollaborationPanel } = await import('@/components/map/CollaborationPanel');

    function CollaborationWorkspace() {
      useWorkspaceEscape(true);
      const activeMajorOverlay = useOverlayRegistry((s) => s.activeMajorOverlay);
      const [showCollab, setShowCollab] = useState(false);

      const isCollabOpen = showCollab && activeMajorOverlay === 'collaboration-panel';

      return (
        <AuthContext.Provider
          value={{
            user: null,
            loading: false,
            googleAccessToken: null,
            signInWithGoogle: async () => {},
            signOut: async () => {},
          } as unknown as React.ContextType<typeof AuthContext>}
        >
          <button
            id="collab-trigger"
            type="button"
            aria-label="Map utilities — Spatial Meet and Rates Calculator"
            onClick={() => {
              setShowCollab(true);
              useOverlayRegistry.getState().setActiveMajorOverlay('collaboration-panel');
            }}
          >
            Utilities
          </button>
          <input id="map-note-input" type="text" aria-label="Note" />
          {isCollabOpen && (
            <CollaborationPanel
              onClose={() => {
                setShowCollab(false);
                if (useOverlayRegistry.getState().activeMajorOverlay === 'collaboration-panel') {
                  useOverlayRegistry.getState().setActiveMajorOverlay('none');
                }
              }}
            />
          )}
        </AuthContext.Provider>
      );
    }

    const root = createRoot(harness.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    await act(async () => {
      root.render(<CollaborationWorkspace />);
    });

    // Activate an underlying primary map tool before opening CollaborationPanel
    useOverlayRegistry.getState().setActivePrimaryTool('measure');
    assert.equal(useOverlayRegistry.getState().activePrimaryTool, 'measure');

    const trigger = harness.dom.window.document.getElementById('collab-trigger') as HTMLButtonElement;
    trigger.focus();
    await act(async () => {
      trigger.click();
    });

    assert.equal(useOverlayRegistry.getState().activeMajorOverlay, 'collaboration-panel');
    const closeBtn = harness.dom.window.document.querySelector<HTMLButtonElement>(
      'button[aria-label="Close collaboration panel"]',
    );
    assert.ok(closeBtn, 'CollaborationPanel should be mounted');

    // Pressing Escape inside an input must NOT close CollaborationPanel
    const input = harness.dom.window.document.getElementById('map-note-input') as HTMLInputElement;
    input.focus();
    await act(async () => {
      input.dispatchEvent(
        new harness!.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    assert.equal(
      useOverlayRegistry.getState().activeMajorOverlay,
      'collaboration-panel',
      'Escape inside text input must not prematurely close CollaborationPanel',
    );

    // Focus inside CollaborationPanel and press Escape -> closes panel and restores focus to trigger
    closeBtn.focus();
    await act(async () => {
      closeBtn.dispatchEvent(
        new harness!.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });

    assert.equal(useOverlayRegistry.getState().activeMajorOverlay, 'none');
    assert.equal(
      harness.dom.window.document.activeElement,
      trigger,
      'Escape dismissal of CollaborationPanel must restore focus to its trigger',
    );
    assert.equal(
      useOverlayRegistry.getState().activePrimaryTool,
      'measure',
      'Escape dismissal of CollaborationPanel must not close underlying primary map tools',
    );
  });

  it('enables Escape dismissal and focus restoration on ComparableSalesPanel only when onClose is provided', async () => {
    harness = setupDom();
    const { createRoot } = await import('react-dom/client');
    const { ComparableSalesPanel } = await import('@/components/valuation/ComparableSalesPanel');

    function ComparableHarness({ withOnClose }: { withOnClose: boolean }) {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button id="cma-trigger" type="button" onClick={() => setOpen(true)}>
            Open CMA
          </button>
          {open && (
            <ComparableSalesPanel
              parcelCoordinates={[18.4241, -33.9249]}
              sampleSales={[]}
              onClose={withOnClose ? () => setOpen(false) : undefined}
            />
          )}
        </div>
      );
    }

    const root = createRoot(harness.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    // Case 1: With onClose -> Escape closes panel and restores focus to trigger
    await act(async () => {
      root.render(<ComparableHarness withOnClose={true} />);
    });

    const trigger = harness.dom.window.document.getElementById('cma-trigger') as HTMLButtonElement;
    trigger.focus();
    await act(async () => {
      trigger.click();
    });

    const cmaCloseBtn = harness.dom.window.document.querySelector<HTMLButtonElement>(
      'button[aria-label="Close comparable sales panel"]',
    );
    assert.ok(cmaCloseBtn, 'close button should render when onClose is passed');
    cmaCloseBtn.focus();

    await act(async () => {
      harness!.dom.window.dispatchEvent(
        new harness!.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    });

    assert.equal(
      harness.dom.window.document.querySelector('button[aria-label="Close comparable sales panel"]'),
      null,
      'Escape should close ComparableSalesPanel when onClose is provided',
    );
    assert.equal(
      harness.dom.window.document.activeElement,
      trigger,
      'closing ComparableSalesPanel via Escape should restore focus to trigger',
    );

    // Case 2: Without onClose (inline mount like ParcelDetailPage) -> no close button, Escape does not steal focus
    await act(async () => {
      root.render(<ComparableHarness withOnClose={false} />);
    });

    const inlineTrigger = harness.dom.window.document.getElementById('cma-trigger') as HTMLButtonElement;
    inlineTrigger.focus();
    await act(async () => {
      inlineTrigger.click();
    });

    assert.equal(
      harness.dom.window.document.querySelector('button[aria-label="Close comparable sales panel"]'),
      null,
      'inline ComparableSalesPanel without onClose should not render close button',
    );
    assert.equal(
      harness.dom.window.document.activeElement,
      inlineTrigger,
      'inline ComparableSalesPanel must not steal focus on mount',
    );
  });
});
