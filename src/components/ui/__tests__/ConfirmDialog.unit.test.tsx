/**
 * ============================================================
 * FILE: src/components/ui/__tests__/ConfirmDialog.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for ConfirmDialog verifying controlled vs uncontrolled
 *   isLoading behavior, spinner rendering, and dismissal blocking while loading.
 *
 * RESPONSIBILITIES:
 *   - Verify ConfirmDialog stays open with loading spinner when callers pass isLoading
 *   - Verify Escape key and button clicks cannot dismiss ConfirmDialog while loading
 *   - Verify ConfirmDialog closes immediately (once) when callers omit isLoading
 *   - Verify Cancel invokes onCancel and onOpenChange(false) once when idle
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting the ConfirmDialog loading/dismissal contract.
 *
 * KEY ELEMENTS:
 *   - jsdom + createRoot + act harness rendering ConfirmDialog
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/ui/ConfirmDialog
 *
 * DATA FLOW:
 *   Input: Controlled and uncontrolled ConfirmDialog wrappers triggered via DOM events
 *   Output: Verified dialog open state, aria-busy, spinner SVG, button disabled state, and callback counts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit test suite for ConfirmDialog controlled loading and dismissal guards.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type React from 'react';
import { JSDOM } from 'jsdom';

interface DomHarness {
  dom: JSDOM;
  doc: Document;
  ReactMod: typeof import('react');
  ConfirmDialog: typeof import('../ConfirmDialog').ConfirmDialog;
  act: typeof import('react').act;
  render: (element: React.ReactElement) => Promise<void>;
  findButtonByText: (text: string) => HTMLButtonElement | null;
}

async function withDom(fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'https://capewise.test/app/profile',
  });

  const g = globalThis as unknown as Record<string, unknown>;
  const prevGlobals: Record<string, unknown> = {
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Element: g.Element,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    SVGElement: g.SVGElement,
    MutationObserver: g.MutationObserver,
    NodeFilter: g.NodeFilter,
    getComputedStyle: g.getComputedStyle,
  };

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
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);

  const ReactMod = await import('react');
  const { act } = ReactMod;
  const { createRoot } = await import('react-dom/client');
  const { ConfirmDialog } = await import('../ConfirmDialog');

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const h: DomHarness = {
    dom,
    doc: dom.window.document,
    ReactMod,
    ConfirmDialog,
    act,
    render: async (element) => {
      await act(async () => {
        root.render(element);
      });
    },
    findButtonByText: (text) => {
      const buttons = Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[];
      return buttons.find((b) => b.textContent?.trim() === text) ?? null;
    },
  };

  try {
    await fn(h);
  } finally {
    try {
      await act(async () => {
        root.unmount();
      });
    } catch {
      // Ignore cleanup unmount errors
    }
    dom.window.close();
    for (const [key, value] of Object.entries(prevGlobals)) {
      g[key] = value;
    }
  }
}

describe('ConfirmDialog', () => {
  it('stays open with spinner when caller passes isLoading and blocks Escape dismissal while loading', async () => {
    await withDom(async (h) => {
      const { ReactMod, ConfirmDialog, act } = h;
      const { useState } = ReactMod;
      const openChanges: boolean[] = [];
      let resolveConfirm: (() => void) | null = null;
      let confirmCalls = 0;
      let cancelCalls = 0;

      function ControlledLoadingHarness() {
        const [open, setOpen] = useState(true);
        const [isLoading, setIsLoading] = useState(false);

        const handleOpenChange = (nextOpen: boolean) => {
          openChanges.push(nextOpen);
          setOpen(nextOpen);
        };

        const handleConfirm = () => {
          confirmCalls += 1;
          setIsLoading(true);
          void new Promise<void>((resolve) => {
            resolveConfirm = resolve;
          }).then(() => {
            setIsLoading(false);
            setOpen(false);
          });
        };

        return ReactMod.createElement(ConfirmDialog, {
          open,
          onOpenChange: handleOpenChange,
          title: 'Request account deletion?',
          description: 'This submits an account deletion request.',
          confirmText: 'Submit deletion request',
          cancelText: 'Cancel',
          variant: 'destructive',
          isLoading,
          onConfirm: handleConfirm,
          onCancel: () => {
            cancelCalls += 1;
          },
        });
      }

      await h.render(ReactMod.createElement(ControlledLoadingHarness));

      const confirmBtn = h.findButtonByText('Submit deletion request');
      assert.ok(confirmBtn, 'Confirm button must render');

      await act(async () => {
        confirmBtn.click();
      });

      assert.equal(confirmCalls, 1, 'onConfirm must be called once');
      assert.deepEqual(openChanges, [], 'onOpenChange(false) must not fire when caller controls isLoading');

      const alertDialog = h.doc.body.querySelector('[role="alertdialog"]');
      assert.ok(alertDialog, 'ConfirmDialog must remain open while loading');
      assert.equal(alertDialog.getAttribute('aria-busy'), 'true', 'Dialog must set aria-busy="true" while loading');

      const loadingConfirmBtn = h.findButtonByText('Submit deletion request');
      const loadingCancelBtn = h.findButtonByText('Cancel');
      assert.ok(loadingConfirmBtn?.disabled, 'Confirm button must be disabled while loading');
      assert.ok(loadingCancelBtn?.disabled, 'Cancel button must be disabled while loading');
      assert.ok(
        loadingConfirmBtn?.querySelector('svg.animate-spin'),
        'Loading spinner must render inside confirm button while loading',
      );

      // Pressing Escape while loading must not dismiss the dialog or invoke onOpenChange(false)
      await act(async () => {
        const escEvent = new h.dom.window.KeyboardEvent('keydown', {
          key: 'Escape',
          code: 'Escape',
          bubbles: true,
          cancelable: true,
        });
        h.doc.dispatchEvent(escEvent);
      });

      assert.deepEqual(openChanges, [], 'Escape must not invoke onOpenChange(false) while loading');
      assert.equal(cancelCalls, 0, 'onCancel must not be invoked while loading');
      assert.ok(
        h.doc.body.querySelector('[role="alertdialog"]'),
        'ConfirmDialog must stay open after Escape while loading',
      );

      // Clicking disabled buttons while loading must be a no-op
      await act(async () => {
        loadingConfirmBtn?.click();
        loadingCancelBtn?.click();
      });
      assert.equal(confirmCalls, 1, 'onConfirm must not re-fire while loading');
      assert.equal(cancelCalls, 0, 'onCancel must not fire while loading');

      // Resolving the async action closes the dialog via the caller
      await act(async () => {
        resolveConfirm?.();
        await Promise.resolve();
      });

      assert.equal(
        h.doc.body.querySelector('[role="alertdialog"]'),
        null,
        'ConfirmDialog must close once caller finishes async confirmation',
      );
    });
  });

  it('closes immediately and calls onOpenChange(false) once when isLoading is omitted', async () => {
    await withDom(async (h) => {
      const { ReactMod, ConfirmDialog, act } = h;
      const { useState } = ReactMod;
      const openChanges: boolean[] = [];
      let confirmCalls = 0;

      function UncontrolledLoadingHarness() {
        const [open, setOpen] = useState(true);
        return ReactMod.createElement(ConfirmDialog, {
          open,
          onOpenChange: (nextOpen: boolean) => {
            openChanges.push(nextOpen);
            setOpen(nextOpen);
          },
          title: 'Delete Organization',
          description: 'This action is irreversible.',
          confirmText: 'Delete',
          variant: 'destructive',
          onConfirm: () => {
            confirmCalls += 1;
          },
        });
      }

      await h.render(ReactMod.createElement(UncontrolledLoadingHarness));

      const confirmBtn = h.findButtonByText('Delete');
      assert.ok(confirmBtn, 'Confirm button must render');

      await act(async () => {
        confirmBtn.click();
      });

      assert.equal(confirmCalls, 1, 'onConfirm must be called once');
      assert.deepEqual(
        openChanges,
        [false],
        'onOpenChange(false) must fire exactly once immediately when isLoading is omitted',
      );
      assert.equal(
        h.doc.body.querySelector('[role="alertdialog"]'),
        null,
        'ConfirmDialog must close immediately when isLoading is omitted',
      );
    });
  });

  it('invokes onCancel and calls onOpenChange(false) once on Cancel when not loading', async () => {
    await withDom(async (h) => {
      const { ReactMod, ConfirmDialog, act } = h;
      const { useState } = ReactMod;
      const openChanges: boolean[] = [];
      let cancelCalls = 0;

      function CancelHarness() {
        const [open, setOpen] = useState(true);
        return ReactMod.createElement(ConfirmDialog, {
          open,
          onOpenChange: (nextOpen: boolean) => {
            openChanges.push(nextOpen);
            setOpen(nextOpen);
          },
          title: 'Confirm Action',
          confirmText: 'Proceed',
          cancelText: 'Cancel',
          isLoading: false,
          onConfirm: () => {},
          onCancel: () => {
            cancelCalls += 1;
          },
        });
      }

      await h.render(ReactMod.createElement(CancelHarness));

      const cancelBtn = h.findButtonByText('Cancel');
      assert.ok(cancelBtn, 'Cancel button must render');

      await act(async () => {
        cancelBtn.click();
      });

      assert.equal(cancelCalls, 1, 'onCancel must be called once');
      assert.deepEqual(openChanges, [false], 'onOpenChange(false) must fire exactly once on Cancel');
      assert.equal(
        h.doc.body.querySelector('[role="alertdialog"]'),
        null,
        'ConfirmDialog must close on Cancel',
      );
    });
  });
});
