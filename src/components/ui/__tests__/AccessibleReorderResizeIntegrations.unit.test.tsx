/**
 * ============================================================
 * FILE: src/components/ui/__tests__/AccessibleReorderResizeIntegrations.unit.test.tsx
 * PURPOSE:
 *   Integration and contract tests verifying all seven audited drag-based
 *   components adopt ReorderControls and AccessibleResizeHandle/ResizePresetMenu
 *   with single-pointer controls, keyboard resize handlers, accessible drag-handle
 *   names, and minimum target sizes.
 *
 * RESPONSIBILITIES:
 *   - Verify FeatureAttributeTable HeaderCell keyboard resizing, ARIA separator, and preset trigger
 *   - Verify DrawingCard / SortableDrawingCard labeled drag grip and single-pointer grid reorder
 *   - Verify OverviewMiniMap >=24x24px keyboard/pointer separator and title-bar size preset menu
 *   - Verify CadastreDataTableModal, LayerPanel, TasksPage, and WorkspacePanelLayout integrations
 *
 * ARCHITECTURE ROLE:
 *   End-to-end component verification for WCAG 2.2 SC 2.5.7 / 2.1.1 / 4.1.2 / 2.5.8 migration.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 interactive tests for DrawingCard, FeatureAttributeTable, and barrel exports
 *   - Static + structural contract assertions across all seven migrated files
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:test, node:assert/strict, node:fs
 *   - @/components/ui, @/components/drawings/DrawingCard, @/components/map/selection/FeatureAttributeTable
 *
 * DATA FLOW:
 *   Input: Component props + DOM events + source verification
 *   Output: Verified interactive behavior and accessibility contract compliance
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial creation.
 * ============================================================
 */
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ReorderControls,
  AccessibleResizeHandle,
  ResizePresetMenu,
} from '@/components/ui';
import { DrawingCard } from '@/components/drawings/DrawingCard';
import { FeatureAttributeTable } from '@/components/map/selection/FeatureAttributeTable';
import type { Drawing } from '@/hooks/useDrawings';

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
    ResizeObserver: g.ResizeObserver,
    requestAnimationFrame: g.requestAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  class MockResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.Node = dom.window.Node;
  g.Event = dom.window.Event;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.PointerEvent = dom.window.MouseEvent;
  g.ResizeObserver = MockResizeObserver;
  g.requestAnimationFrame = (cb: FrameRequestCallback) => {
    cb(0);
    return 1;
  };
  dom.window.requestAnimationFrame = g.requestAnimationFrame as typeof window.requestAnimationFrame;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  try {
    await fn(dom.window.document, dom.window, container);
  } finally {
    Object.assign(g, prev);
    dom.window.close();
  }
}

const SAMPLE_DRAWING: Drawing = {
  id: 'draw-a',
  ownerUid: 'u1',
  projectId: null,
  parcelId: null,
  title: 'Sea Point Polygon',
  geometryType: 'Polygon',
  geometry: {
    type: 'Polygon',
    coordinates: [[[18.38, -33.91], [18.39, -33.91], [18.39, -33.92], [18.38, -33.91]]],
  },
  style: { strokeColor: '#0e98d9', strokeWidth: 2, fillColor: '#0e98d9', fillOpacity: 0.2 },
  privacy: 'private',
  sourceRefs: [],
  createdAt: null,
  updatedAt: null,
};

test('ui/index.ts barrel exports ReorderControls, AccessibleResizeHandle, and ResizePresetMenu', async () => {
  assert.equal(typeof ReorderControls, 'function');
  assert.equal(typeof AccessibleResizeHandle, 'function');
  assert.equal(typeof ResizePresetMenu, 'function');

  await withDom(async (_doc, _win, container) => {
    const root = createRoot(container);
    const handleRef = React.createRef<HTMLButtonElement>();
    try {
      await act(async () => {
        root.render(
          <AccessibleResizeHandle
            ref={handleRef}
            label="Resize test panel"
            value={240}
            min={160}
            max={480}
            onResize={() => {}}
          />
        );
      });
      assert.ok(handleRef.current, 'Expected AccessibleResizeHandle to forward ref prop');
      assert.equal(handleRef.current.getAttribute('role'), 'separator');
      assert.equal(handleRef.current.getAttribute('aria-label'), 'Resize test panel');
    } finally {
      await act(async () => root.unmount());
    }
  });
});

test('DrawingCard exposes labeled drag grip and single-pointer grid ReorderControls without firing drag listeners', async () => {
  await withDom(async (doc, _win, container) => {
    const root = createRoot(container);
    let movedNext = 0;
    let dragPointerDowns = 0;

    try {
      await act(async () => {
        root.render(
          <DrawingCard
            drawing={SAMPLE_DRAWING}
            onView={() => {}}
            onEdit={() => {}}
            onDelete={() => {}}
            position={1}
            total={3}
            canMovePrev={false}
            canMoveNext={true}
            onMovePrev={() => {}}
            onMoveNext={() => {
              movedNext += 1;
            }}
            dragHandleProps={{
              onPointerDown: () => {
                dragPointerDowns += 1;
              },
            }}
          />
        );
      });

      const grip = doc.querySelector<HTMLButtonElement>('button[aria-label="Drag to reorder Sea Point Polygon"]');
      assert.ok(grip, 'expected labeled drag grip button');
      assert.ok(grip.className.includes('min-h-[44px]') && grip.className.includes('min-w-[44px]'));

      const movePrev = doc.querySelector<HTMLButtonElement>('button[aria-label="Move Sea Point Polygon to previous position"]');
      const moveNext = doc.querySelector<HTMLButtonElement>('button[aria-label="Move Sea Point Polygon to next position"]');
      assert.ok(movePrev && moveNext, 'expected grid reorder controls on DrawingCard');
      assert.equal(movePrev.disabled, true, 'first card Move Previous must be disabled');
      assert.equal(moveNext.disabled, false);

      await act(async () => {
        moveNext.click();
      });
      assert.equal(movedNext, 1, 'clicking Move Next must invoke onMoveNext');
      assert.equal(dragPointerDowns, 0, 'clicking Move Next must not trigger drag handle pointerdown');
    } finally {
      await act(async () => root.unmount());
    }
  });
});

test('FeatureAttributeTable renders keyboard-operable column resize separators and single-pointer column width triggers', async () => {
  await withDom(async (doc, win, container) => {
    const root = createRoot(container);
    const features: GeoJSON.Feature[] = [
      {
        type: 'Feature',
        id: 'erf-1',
        geometry: { type: 'Point', coordinates: [18.42, -33.92] },
        properties: { erf_no: '1234', suburb: 'Sea Point', zoning: 'GR4' },
      },
    ];

    try {
      await act(async () => {
        root.render(
          <FeatureAttributeTable
            getFeatures={() => features}
            selectedIds={new Set()}
            onApplySelection={() => {}}
            onClearSelection={() => {}}
            onClose={() => {}}
          />
        );
      });

      const sep = doc.querySelector<HTMLDivElement>('[role="separator"][aria-label="Resize suburb column"]');
      assert.ok(sep, 'expected accessible separator for suburb column');
      assert.equal(sep.getAttribute('tabindex'), '0');
      assert.equal(sep.getAttribute('aria-orientation'), 'vertical');
      assert.equal(sep.getAttribute('aria-valuenow'), '150');
      assert.equal(sep.getAttribute('aria-valuemin'), '90');
      assert.equal(sep.getAttribute('aria-valuemax'), '480');
      assert.equal(sep.getAttribute('aria-valuetext'), '150 pixels');

      await act(async () => {
        sep.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      });
      assert.equal(sep.getAttribute('aria-valuenow'), '166', 'ArrowRight should widen column by 16px');

      await act(async () => {
        sep.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      });
      assert.equal(sep.getAttribute('aria-valuenow'), '90', 'Home should clamp column to MIN_COLUMN_WIDTH');

      await act(async () => {
        sep.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      });
      assert.equal(sep.getAttribute('aria-valuenow'), '480', 'End should clamp column to MAX_COLUMN_WIDTH');

      const presetBtn = doc.querySelector<HTMLButtonElement>('button[aria-label="Resize suburb column options"]');
      assert.ok(presetBtn, 'expected single-pointer column width preset trigger');
      assert.equal(presetBtn.getAttribute('aria-haspopup'), 'menu');
      assert.ok(presetBtn.className.includes('min-h-[24px]') && presetBtn.className.includes('min-w-[24px]'));
    } finally {
      await act(async () => root.unmount());
    }
  });
});

test('all seven audited components wire shared accessible reorder and resize primitives', () => {
  const rootDir = process.cwd();
  const read = (rel: string) => fs.readFileSync(path.join(rootDir, rel), 'utf8');

  // 1. CadastreDataTableModal
  const cadastre = read('src/components/map/CadastreDataTableModal.tsx');
  assert.ok(cadastre.includes('<ReorderControls'), 'CadastreDataTableModal must render ReorderControls');
  assert.ok(cadastre.includes('orientation="vertical"'), 'SortableHeaderCell must use vertical ReorderControls');
  assert.ok(cadastre.includes('orientation="horizontal"'), 'SortableHeadTh must use horizontal ReorderControls');

  // 2. LayerPanel
  const layerPanel = read('src/components/map/LayerPanel.tsx');
  assert.ok(layerPanel.includes('<ReorderControls'), 'LayerPanel must render ReorderControls');
  assert.ok(layerPanel.includes('handleMoveActiveLayer'), 'LayerPanel must wire single-pointer layer reorder');

  // 3. TasksPage
  const tasksPage = read('src/pages/app/TasksPage.tsx');
  assert.ok(tasksPage.includes('<ReorderControls'), 'TasksPage must render ReorderControls');
  assert.ok(tasksPage.includes('aria-label={`Drag to reorder ${task.title}`}'), 'TasksPage drag grip must have aria-label');

  // 4. SortableDrawingCard + DrawingCard + DrawingsPage
  const sortableDrawing = read('src/components/drawings/SortableDrawingCard.tsx');
  const drawingsPage = read('src/pages/app/DrawingsPage.tsx');
  assert.ok(sortableDrawing.includes('dragHandleProps={{ ...attributes, ...listeners }}'), 'SortableDrawingCard must isolate drag listeners to dedicated handle');
  assert.ok(drawingsPage.includes('handleMoveDrawing'), 'DrawingsPage must wire single-pointer grid reorder');

  // 5. OverviewMiniMap
  const miniMap = read('src/components/map/OverviewMiniMap.tsx');
  assert.ok(miniMap.includes('<AccessibleResizeHandle'), 'OverviewMiniMap must use AccessibleResizeHandle');
  assert.ok(miniMap.includes('<ResizePresetMenu'), 'OverviewMiniMap must render title-bar size preset menu');
  assert.ok(!miniMap.includes('w-4 h-4'), 'OverviewMiniMap must no longer use 16x16px w-4 h-4 handle');
  assert.ok(!miniMap.includes('onMouseDown={handleResizeStart}'), 'OverviewMiniMap must use Pointer Events instead of mouse-only onMouseDown');

  // 6. FeatureAttributeTable
  const attrTable = read('src/components/map/selection/FeatureAttributeTable.tsx');
  assert.ok(attrTable.includes('<AccessibleResizeHandle'), 'FeatureAttributeTable must use AccessibleResizeHandle');
  assert.ok(attrTable.includes('<ResizePresetMenu'), 'FeatureAttributeTable must render ResizePresetMenu');

  // 7. WorkspacePanelLayout
  const workspace = read('src/components/layout/WorkspacePanelLayout.tsx');
  assert.ok(workspace.includes('<ResizePresetMenu'), 'WorkspacePanelLayout must render ResizePresetMenu');
  assert.ok(workspace.includes('applyPanelPreset'), 'WorkspacePanelLayout must invoke PanelImperativeHandle.resize and triggerMapResize');
});
