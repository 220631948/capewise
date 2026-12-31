/**
 * ============================================================
 * FILE: src/components/ui/__tests__/AccessibleResizeHandle.unit.test.tsx
 * PURPOSE:
 *   Unit and interaction tests for AccessibleResizeHandle and ResizePresetMenu
 *   verifying WCAG 2.2 keyboard operation, ARIA separator value semantics,
 *   pointer drag clamping, and single-pointer preset controls.
 *
 * RESPONSIBILITIES:
 *   - Verify role="separator", tabIndex=0, aria-orientation, aria-label,
 *     aria-valuenow, aria-valuemin, aria-valuemax, and aria-valuetext
 *   - Verify Arrow keys, Shift+Arrow, Home, End, and clamping
 *   - Verify invertDirection and 2D secondary-axis keyboard resizing
 *   - Verify pointer drag resizing with touch-none applied to the handle
 *   - Verify ResizePresetMenu renders an accessible trigger outside role="separator"
 *
 * ARCHITECTURE ROLE:
 *   Automated regression test suite for WCAG 2.2 SC 2.5.7 / 2.1.1 / 4.1.2 / 2.5.8.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 createRoot + act interactive harness
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:test, node:assert/strict
 *   - ../AccessibleResizeHandle
 *
 * DATA FLOW:
 *   Input: AccessibleResizeHandle & ResizePresetMenu props + keyboard/pointer events
 *   Output: Verified clamped resize values and ARIA attributes
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Dynamically import AccessibleResizeHandle and ResizePresetMenu after JSDOM setup so @radix-ui/utils canUseDOM evaluates true.
 *   - 2026-12-24: Initial creation.
 * ============================================================
 */
import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';

async function withDom(fn: (doc: Document, win: JSDOM['window'], container: HTMLElement) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    Node: g.Node,
    Event: g.Event,
    KeyboardEvent: g.KeyboardEvent,
    MouseEvent: g.MouseEvent,
    PointerEvent: g.PointerEvent,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  try {
    await fn(dom.window.document, dom.window, container);
  } finally {
    Object.assign(g, prev);
    dom.window.close();
  }
}

test('AccessibleResizeHandle exposes ARIA separator semantics and handles Arrow, Shift+Arrow, Home, and End keys', async () => {
  await withDom(async (doc, win, container) => {
    const { AccessibleResizeHandle } = await import('../AccessibleResizeHandle');
    const root = createRoot(container);

    const Harness = () => {
      const [width, setWidth] = useState(150);
      return (
        <AccessibleResizeHandle
          label="Resize suburb column"
          orientation="vertical"
          value={width}
          min={90}
          max={480}
          step={16}
          largeStep={48}
          onResize={setWidth}
        />
      );
    };

    try {
      await act(async () => {
        root.render(<Harness />);
      });

      const sep = doc.querySelector<HTMLDivElement>('[role="separator"]');
      assert.ok(sep, 'expected role="separator" element');
      assert.equal(sep.getAttribute('tabindex'), '0');
      assert.equal(sep.getAttribute('aria-orientation'), 'vertical');
      assert.equal(sep.getAttribute('aria-label'), 'Resize suburb column');
      assert.equal(sep.getAttribute('aria-valuenow'), '150');
      assert.equal(sep.getAttribute('aria-valuemin'), '90');
      assert.equal(sep.getAttribute('aria-valuemax'), '480');
      assert.equal(sep.getAttribute('aria-valuetext'), '150 pixels');
      assert.ok(sep.className.includes('touch-none'), 'resize handle must apply touch-none');

      await act(async () => {
        sep.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      });
      assert.equal(sep.getAttribute('aria-valuenow'), '166');

      await act(async () => {
        sep.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }));
      });
      assert.equal(sep.getAttribute('aria-valuenow'), '214');

      await act(async () => {
        sep.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      });
      assert.equal(sep.getAttribute('aria-valuenow'), '198');

      await act(async () => {
        sep.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      });
      assert.equal(sep.getAttribute('aria-valuenow'), '90');

      await act(async () => {
        sep.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      });
      assert.equal(sep.getAttribute('aria-valuenow'), '480');
    } finally {
      await act(async () => root.unmount());
    }
  });
});

test('AccessibleResizeHandle supports invertDirection, secondary-axis keyboard resize, and pointer dragging', async () => {
  await withDom(async (doc, win, container) => {
    const { AccessibleResizeHandle } = await import('../AccessibleResizeHandle');
    const root = createRoot(container);
    const secondaryDeltas: number[] = [];

    const Harness = () => {
      const [width, setWidth] = useState(240);
      return (
        <AccessibleResizeHandle
          label="Resize overview mini-map"
          orientation="vertical"
          value={width}
          min={160}
          max={400}
          step={20}
          invertDirection={true}
          valueText={`${width} by 180 pixels`}
          onResize={setWidth}
          onSecondaryResize={(delta) => secondaryDeltas.push(delta)}
        />
      );
    };

    try {
      await act(async () => {
        root.render(<Harness />);
      });

      const sep = doc.querySelector<HTMLDivElement>('[role="separator"]')!;
      assert.equal(sep.getAttribute('aria-valuetext'), '240 by 180 pixels');

      // With invertDirection=true, ArrowLeft increases width
      await act(async () => {
        sep.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      });
      assert.equal(sep.getAttribute('aria-valuenow'), '260');

      // ArrowUp triggers secondary axis resize
      await act(async () => {
        sep.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      });
      assert.deepEqual(secondaryDeltas, [20]);

      // Pointer drag left by 30px increases inverted handle by 30px
      await act(async () => {
        sep.dispatchEvent(new win.MouseEvent('pointerdown', { button: 0, clientX: 200, bubbles: true }));
      });
      await act(async () => {
        win.dispatchEvent(new win.MouseEvent('pointermove', { clientX: 170, bubbles: true }));
      });
      await act(async () => {
        win.dispatchEvent(new win.MouseEvent('pointerup', { bubbles: true }));
      });
      assert.equal(sep.getAttribute('aria-valuenow'), '290');
    } finally {
      await act(async () => root.unmount());
    }
  });
});

test('ResizePresetMenu renders accessible trigger button with default (44px) and compact (24px) densities', async () => {
  await withDom(async (doc, _win, container) => {
    const { ResizePresetMenu } = await import('../AccessibleResizeHandle');
    const root = createRoot(container);
    try {
      await act(async () => {
        root.render(
          <div>
            <ResizePresetMenu
              label="Overview mini-map size presets"
              density="default"
              presets={[{ label: 'Compact (160×120)', value: 160 }]}
              onResize={() => {}}
            />
            <ResizePresetMenu
              label="Resize erf column options"
              density="compact"
              presets={[{ label: 'Wide (260px)', value: 260 }]}
              onResize={() => {}}
            />
          </div>
        );
      });

      const defaultTrigger = doc.querySelector<HTMLButtonElement>('button[aria-label="Overview mini-map size presets"]');
      assert.ok(defaultTrigger);
      assert.equal(defaultTrigger.getAttribute('aria-haspopup'), 'menu');
      assert.ok(defaultTrigger.className.includes('h-11') && defaultTrigger.className.includes('w-11'));

      const compactTrigger = doc.querySelector<HTMLButtonElement>('button[aria-label="Resize erf column options"]');
      assert.ok(compactTrigger);
      assert.ok(compactTrigger.className.includes('min-h-[24px]') && compactTrigger.className.includes('min-w-[24px]'));
    } finally {
      await act(async () => root.unmount());
    }
  });
});
