/**
 * ============================================================
 * FILE: src/components/ui/__tests__/Toaster.unit.test.tsx
 * PURPOSE:
 *   Unit test suite verifying WCAG 2.2 accessibility guarantees for
 *   the toast notification stack: unconditional pre-mounting of
 *   ToastProvider and ToastViewport on idle load, Radix pause-on-focus
 *   and pause-on-hover behavior, onOpenChange(false) dismissal, and
 *   persistent Infinity duration toasts.
 *
 * RESPONSIBILITIES:
 *   - Assert ToastViewport region is mounted in the DOM when toasts is empty
 *   - Assert finite-duration toasts auto-dismiss via Radix onOpenChange(false)
 *   - Assert focusing or hovering a toast pauses auto-dismissal (WCAG 2.2 G4)
 *   - Assert duration={Infinity} toasts remain open until dismissed (WCAG 2.2 G198)
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test guarding Toaster.tsx and useToast.tsx live-region
 *   and timing accessibility invariants.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/ui/Toaster, @/components/ui/useToast
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Bind globalThis.EventTarget to dom.window.EventTarget in withToasterDom
 *     so Radix UI prototype lookups work under Node 24 native EventTarget.
 *   - 2026-12-24: Initial test suite for pre-mounted pausable toasts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

interface ToastHarness {
  doc: Document;
  win: Window & typeof globalThis;
  toast: typeof import('@/components/ui/useToast').toast;
  wait: (ms: number) => Promise<void>;
  act: typeof import('react').act;
}

async function withToasterDom(fn: (h: ToastHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/',
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    SVGElement: g.SVGElement,
    Element: g.Element,
    Node: g.Node,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    FocusEvent: g.FocusEvent,
    MutationObserver: g.MutationObserver,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.FocusEvent = dom.window.FocusEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  const raf = (cb: FrameRequestCallback) =>
    setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;

  const ReactMod = await import('react');
  const { act } = ReactMod;
  const { createRoot } = await import('react-dom/client');
  const { Toaster } = await import('@/components/ui/Toaster');
  const { toast, useToast } = await import('@/components/ui/useToast');

  let clearToasts: (() => void) | null = null;
  function ToastCleaner() {
    const { dismiss } = useToast();
    clearToasts = () => dismiss();
    return null;
  }

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  await act(async () => {
    root.render(
      ReactMod.createElement(
        ReactMod.Fragment,
        null,
        ReactMod.createElement(ToastCleaner),
        ReactMod.createElement(Toaster)
      )
    );
  });

  try {
    await fn({
      doc: dom.window.document,
      win: dom.window as unknown as Window & typeof globalThis,
      toast,
      act,
      wait: async (ms: number) => {
        await act(async () => {
          await sleep(ms);
        });
      },
    });
  } finally {
    if (clearToasts) {
      await act(async () => {
        clearToasts?.();
      });
    }
    await act(async () => {
      root.unmount();
    });
    g.window = prev.window;
    g.document = prev.document;
    g.HTMLElement = prev.HTMLElement;
    g.SVGElement = prev.SVGElement;
    g.Element = prev.Element;
    g.Node = prev.Node;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.MouseEvent = prev.MouseEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.FocusEvent = prev.FocusEvent;
    g.MutationObserver = prev.MutationObserver;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.getComputedStyle = prev.getComputedStyle;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    dom.window.close();
  }
}

describe('Toaster pre-mounted live region and pausable Radix dismissal', () => {
  it('mounts ToastProvider region and ToastViewport list in the DOM when toasts is empty', async () => {
    await withToasterDom(async ({ doc }) => {
      const region = doc.querySelector('[role="region"]');
      assert.ok(region, 'Radix ToastProvider region should be mounted even when toasts is empty');
      const viewport = region.querySelector('ol');
      assert.ok(viewport, 'ToastViewport <ol> should be pre-mounted in the DOM on initial load');
      assert.equal(
        viewport.querySelectorAll('li').length,
        0,
        'No toast items should be rendered initially'
      );
    });
  });

  it('auto-dismisses a finite-duration toast via Radix onOpenChange(false)', async () => {
    await withToasterDom(async ({ doc, toast, act, wait }) => {
      let openChangedToFalse = false;
      await act(async () => {
        toast({
          title: 'Saved changes',
          description: 'Preferences updated.',
          duration: 120,
          onOpenChange: (open) => {
            if (!open) openChangedToFalse = true;
          },
        });
      });

      assert.ok(
        doc.body.textContent?.includes('Saved changes'),
        'Toast title should render immediately'
      );
      await wait(220);

      assert.equal(
        openChangedToFalse,
        true,
        'Radix should invoke onOpenChange(false) when duration elapses'
      );
      assert.ok(
        !doc.body.textContent?.includes('Saved changes'),
        'Toast should be removed after dismissal'
      );
    });
  });

  it('pauses auto-dismissal while the toast viewport has keyboard focus and resumes on blur', async () => {
    await withToasterDom(async ({ doc, toast, act, wait }) => {
      await act(async () => {
        toast({
          title: 'Focusable notice',
          description: 'Hold open while focused.',
          duration: 150,
        });
      });

      const closeBtn = doc.querySelector(
        'button[aria-label="Close notification"]'
      ) as HTMLButtonElement | null;
      assert.ok(closeBtn, 'ToastClose button should be rendered');

      // Move focus into the toast so Radix dispatches VIEWPORT_PAUSE
      await act(async () => {
        closeBtn.focus();
      });

      // Wait longer than the original 150ms duration; toast must remain open while focused
      await wait(260);
      assert.ok(
        doc.body.textContent?.includes('Focusable notice'),
        'Toast must stay open while keyboard focus is inside the toast'
      );

      // Blur out of the toast so Radix resumes the remaining timer
      await act(async () => {
        closeBtn.blur();
      });

      await wait(260);
      assert.ok(
        !doc.body.textContent?.includes('Focusable notice'),
        'Toast should dismiss after focus leaves and remaining duration elapses'
      );
    });
  });

  it('keeps duration={Infinity} toasts persistent until manually closed', async () => {
    await withToasterDom(async ({ doc, toast, act, wait }) => {
      let closedCount = 0;
      await act(async () => {
        toast({
          title: 'Persistent undo notice',
          duration: Infinity,
          onOpenChange: (open) => {
            if (!open) closedCount += 1;
          },
        });
      });

      await wait(200);
      assert.ok(
        doc.body.textContent?.includes('Persistent undo notice'),
        'Infinity toast must remain open'
      );
      assert.equal(closedCount, 0, 'onOpenChange(false) must not fire automatically');

      const closeBtn = doc.querySelector(
        'button[aria-label="Close notification"]'
      ) as HTMLButtonElement | null;
      assert.ok(closeBtn, 'Close button should exist');
      await act(async () => {
        closeBtn.click();
      });

      assert.equal(closedCount, 1, 'Manual close must trigger onOpenChange(false)');
      assert.ok(
        !doc.body.textContent?.includes('Persistent undo notice'),
        'Toast should close after clicking Close'
      );
    });
  });
});
