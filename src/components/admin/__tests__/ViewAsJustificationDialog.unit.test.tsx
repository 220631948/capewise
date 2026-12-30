/**
 * ============================================================
 * FILE: src/components/admin/__tests__/ViewAsJustificationDialog.unit.test.tsx
 * PURPOSE:
 *   Unit test suite verifying ViewAsJustificationDialog required-field
 *   accessibility semantics: htmlFor/id label association, required and
 *   aria-required="true", aria-hidden decorative asterisk, and
 *   aria-invalid / aria-describedby error linkage.
 *
 * RESPONSIBILITIES:
 *   - Mount ViewAsJustificationDialog in a JSDOM environment with Radix globals
 *   - Assert textarea carries required, aria-required="true", and aria-invalid
 *   - Assert label associates with textarea via htmlFor/id and hides "*"
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting WCAG 2.2 SC 1.3.1, SC 3.3.1, SC 3.3.2,
 *   and ARIA2 on the admin View-As justification dialog.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/components/admin/ViewAsJustificationDialog
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial accessibility unit test for ViewAsJustificationDialog.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

async function withRadixDom(fn: (doc: Document) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/admin/users',
  });
  const g = globalThis as unknown as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    Node: g.Node,
    Event: g.Event,
    EventTarget: g.EventTarget,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    MutationObserver: g.MutationObserver,
    getComputedStyle: g.getComputedStyle,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    ResizeObserver: g.ResizeObserver,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.EventTarget = dom.window.EventTarget;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  try {
    await fn(dom.window.document);
  } finally {
    for (const [key, val] of Object.entries(prev)) {
      g[key] = val;
    }
    dom.window.close();
  }
}

describe('ViewAsJustificationDialog accessibility', () => {
  it('exposes required, aria-required="true", aria-invalid, label association, and aria-hidden asterisk', async () => {
    await withRadixDom(async (doc) => {
      const React = await import('react');
      const { createRoot } = await import('react-dom/client');
      const { ViewAsJustificationDialog } = await import(
        '@/components/admin/ViewAsJustificationDialog'
      );

      const container = doc.getElementById('root')!;
      const root = createRoot(container);

      try {
        await React.act(async () => {
          root.render(
            React.createElement(ViewAsJustificationDialog, {
              open: true,
              onOpenChange: () => {},
              targetLabel: 'analyst@capewise.test',
              onConfirm: () => {},
            })
          );
        });
        await new Promise((resolve) => setTimeout(resolve, 35));

        const textarea = doc.querySelector('textarea') as HTMLTextAreaElement | null;
        assert.ok(textarea, 'justification textarea must render when dialog is open');
        assert.equal(textarea.required, true, 'textarea must set native required');
        assert.equal(textarea.getAttribute('aria-required'), 'true');
        assert.equal(textarea.getAttribute('aria-invalid'), 'false');

        const label = doc.querySelector(`label[for="${textarea.id}"]`);
        assert.ok(label, 'label must associate with textarea via htmlFor/id');
        const asterisk = label.querySelector('span[aria-hidden="true"]');
        assert.ok(asterisk && asterisk.textContent?.trim() === '*', 'asterisk must be aria-hidden');
      } finally {
        await React.act(async () => {
          root.unmount();
        });
      }
    });
  });
});
