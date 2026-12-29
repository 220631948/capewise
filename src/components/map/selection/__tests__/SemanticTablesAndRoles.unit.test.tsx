/**
 * ============================================================
 * FILE: src/components/map/selection/__tests__/SemanticTablesAndRoles.unit.test.tsx
 * PURPOSE:
 *   Accessibility regression unit tests covering:
 *   - FeatureAttributeTable semantic role="table" structure, aria-labelledby,
 *     role="rowgroup", role="cell", aria-rowcount/aria-rowindex/aria-colindex,
 *     and mouse + keyboard row selection (click, Ctrl/Cmd, Shift).
 *   - TenantSwitcher collapsed retry button without role="status", sibling
 *     sr-only status live region, and interactive keyboard handling.
 *   - SuperAdminDashboard diagnostics table cells without role="status" and
 *     inner role="status" aria-live="polite" spans.
 *   - ESLint legacy allowlist cleanup for remediated files.
 *
 * RESPONSIBILITIES:
 *   - Guard WCAG 2.2 SC 1.3.1, SC 2.1.1, SC 4.1.2, and SC 4.1.3 contracts.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { SelectionAction } from '@/hooks/useSpatialSelection';
import { JSX_A11Y_LEGACY_ALLOWLIST } from '../../../../../eslint-jsx-a11y-legacy-allowlist.mjs';

async function withDom(run: (dom: JSDOM, container: HTMLElement) => Promise<void>) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const globals = globalThis as Record<string, unknown>;
  const saved: Record<string, unknown> = {
    window: globals.window,
    document: globals.document,
    Document: globals.Document,
    Element: globals.Element,
    HTMLElement: globals.HTMLElement,
    Node: globals.Node,
    Event: globals.Event,
    MouseEvent: globals.MouseEvent,
    KeyboardEvent: globals.KeyboardEvent,
    ResizeObserver: globals.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: globals.IS_REACT_ACT_ENVIRONMENT,
  };

  globals.window = dom.window;
  globals.document = dom.window.document;
  globals.Document = dom.window.Document;
  globals.Element = dom.window.Element;
  globals.HTMLElement = dom.window.HTMLElement;
  globals.Node = dom.window.Node;
  globals.Event = dom.window.Event;
  globals.MouseEvent = dom.window.MouseEvent;
  globals.KeyboardEvent = dom.window.KeyboardEvent;
  globals.ResizeObserver = class {
    private callback: ResizeObserverCallback;
    constructor(callback: ResizeObserverCallback) {
      this.callback = callback;
    }
    observe(target: Element) {
      this.callback(
        [
          {
            target,
            contentRect: { width: 800, height: 400, top: 0, left: 0, bottom: 400, right: 800, x: 0, y: 0, toJSON: () => ({}) },
            borderBoxSize: [{ inlineSize: 800, blockSize: 400 }],
            contentBoxSize: [{ inlineSize: 800, blockSize: 400 }],
            devicePixelContentBoxSize: [{ inlineSize: 800, blockSize: 400 }],
          } as unknown as ResizeObserverEntry,
        ],
        this as unknown as ResizeObserver
      );
    }
    unobserve() {}
    disconnect() {}
  };
  globals.IS_REACT_ACT_ENVIRONMENT = true;

  // Give virtualized scroll containers a deterministic height in JSDOM
  const origGetBoundingClientRect = dom.window.HTMLElement.prototype.getBoundingClientRect;
  dom.window.HTMLElement.prototype.getBoundingClientRect = function () {
    return {
      width: 800,
      height: 400,
      top: 0,
      left: 0,
      bottom: 400,
      right: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect;
  };
  Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get: () => 400,
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get: () => 800,
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 400,
  });
  Object.defineProperty(dom.window.HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => 800,
  });

  const container = dom.window.document.getElementById('root')!;
  try {
    await run(dom, container);
  } finally {
    dom.window.HTMLElement.prototype.getBoundingClientRect = origGetBoundingClientRect;
    for (const [key, val] of Object.entries(saved)) {
      globals[key] = val;
    }
    dom.window.close();
  }
}

const SAMPLE_FEATURES: GeoJSON.Feature[] = [
  {
    type: 'Feature',
    id: 'erf-1',
    geometry: { type: 'Point', coordinates: [18.42, -33.92] },
    properties: { erf_no: '1001', suburb: 'Sea Point', zoning: 'GR4' },
  },
  {
    type: 'Feature',
    id: 'erf-2',
    geometry: { type: 'Point', coordinates: [18.43, -33.93] },
    properties: { erf_no: '1002', suburb: 'Green Point', zoning: 'MU2' },
  },
  {
    type: 'Feature',
    id: 'erf-3',
    geometry: { type: 'Point', coordinates: [18.44, -33.94] },
    properties: { erf_no: '1003', suburb: 'Camps Bay', zoning: 'SR1' },
  },
];

describe('Semantic tables, role overrides, and lint allowlist remediation', () => {
  it('FeatureAttributeTable renders semantic role="table" with rowgroups, indexes, and keyboard/mouse row selection', async () => {
    await withDom(async (dom, container) => {
      const [{ createRoot }, { FeatureAttributeTable }] = await Promise.all([
        import('react-dom/client'),
        import('../FeatureAttributeTable'),
      ]);
      const root = createRoot(container);
      const calls: Array<{ action: SelectionAction; ids: Array<string | number | undefined> }> = [];

      try {
        await act(async () => {
          root.render(
            React.createElement(FeatureAttributeTable, {
              getFeatures: () => SAMPLE_FEATURES,
              selectedIds: new Set(['erf-2']),
              onApplySelection: (action, features) => {
                calls.push({ action, ids: features.map((f) => f.id) });
              },
              onClearSelection: () => {},
              onClose: () => {},
            })
          );
        });

        // No role="grid" or role="gridcell"
        assert.strictEqual(container.querySelector('[role="grid"]'), null, 'must not render role="grid"');
        assert.strictEqual(container.querySelector('[role="gridcell"]'), null, 'must not render role="gridcell"');

        // Semantic role="table" labelled by the <h2> heading
        const table = container.querySelector('[role="table"]');
        assert.ok(table, 'must render role="table"');
        const labelledBy = table.getAttribute('aria-labelledby');
        assert.ok(labelledBy, 'role="table" must declare aria-labelledby');
        const heading = dom.window.document.getElementById(labelledBy);
        assert.ok(heading && heading.tagName === 'H2', 'aria-labelledby must reference the <h2> heading');
        assert.strictEqual(table.getAttribute('aria-rowcount'), '4', 'aria-rowcount must include header + 3 data rows');
        assert.strictEqual(table.getAttribute('aria-colcount'), '3', 'aria-colcount must match column count');

        // Two role="rowgroup" containers (header + body)
        const rowgroups = Array.from(table.querySelectorAll(':scope > [role="rowgroup"]'));
        assert.strictEqual(rowgroups.length, 2, 'must wrap header and body in role="rowgroup"');

        // Header row and columnheaders with aria-rowindex / aria-colindex
        const headerRow = rowgroups[0].querySelector('[role="row"]');
        assert.ok(headerRow, 'header rowgroup must contain a role="row"');
        assert.strictEqual(headerRow.getAttribute('aria-rowindex'), '1');
        const colHeaders = Array.from(headerRow.querySelectorAll('[role="columnheader"]'));
        assert.strictEqual(colHeaders.length, 3);
        assert.deepStrictEqual(
          colHeaders.map((h) => h.getAttribute('aria-colindex')),
          ['1', '2', '3']
        );

        // Body rows with aria-rowindex and role="cell" with aria-colindex
        const bodyRows = Array.from(rowgroups[1].querySelectorAll('[role="row"]'));
        assert.strictEqual(bodyRows.length, 3, 'all 3 sample rows should render inside virtualized viewport');
        assert.deepStrictEqual(
          bodyRows.map((r) => r.getAttribute('aria-rowindex')),
          ['2', '3', '4']
        );
        for (const row of bodyRows) {
          assert.strictEqual(row.getAttribute('aria-selected'), null, 'role="row" inside role="table" must not carry aria-selected');
          assert.strictEqual(row.getAttribute('tabindex'), null, 'role="row" must not be directly focusable');
          const cells = Array.from(row.querySelectorAll('[role="cell"]'));
          assert.strictEqual(cells.length, 3);
          assert.deepStrictEqual(
            cells.map((c) => c.getAttribute('aria-colindex')),
            ['1', '2', '3']
          );
        }

        // Focusable selection buttons inside each row
        const buttons = bodyRows.map((r) => r.querySelector('button[type="button"]') as HTMLButtonElement | null);
        assert.ok(buttons.every(Boolean), 'each row must expose a focusable native button');
        assert.strictEqual(buttons[0]!.getAttribute('aria-pressed'), 'false');
        assert.strictEqual(buttons[1]!.getAttribute('aria-pressed'), 'true');

        // Plain click -> 'new'
        await act(async () => {
          buttons[0]!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });
        assert.deepStrictEqual(calls.at(-1), { action: 'new', ids: ['erf-1'] });

        // Ctrl+click -> 'add'
        await act(async () => {
          buttons[2]!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true, ctrlKey: true }));
        });
        assert.deepStrictEqual(calls.at(-1), { action: 'add', ids: ['erf-3'] });

        // Shift+Enter keyboard range selection -> 'add' from lastClickedIndex (2) to 0
        await act(async () => {
          buttons[0]!.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true }));
        });
        assert.deepStrictEqual(calls.at(-1), { action: 'add', ids: ['erf-1', 'erf-2', 'erf-3'] });
      } finally {
        await act(async () => {
          root.unmount();
        });
      }
    });
  });

  it('TenantSwitcher, SuperAdminDashboard, and ESLint allowlist preserve semantic roles', () => {
    const rootDir = process.cwd();
    const tenantSwitcherSrc = fs.readFileSync(path.join(rootDir, 'src/components/TenantSwitcher.tsx'), 'utf8');
    const superAdminSrc = fs.readFileSync(path.join(rootDir, 'src/pages/app/SuperAdminDashboard.tsx'), 'utf8');

    assert.ok(
      !/<button[^>]*role="status"/.test(tenantSwitcherSrc),
      'TenantSwitcher must not override retry <button> with role="status"'
    );
    assert.ok(
      tenantSwitcherSrc.includes('<span role="status" aria-live="polite" className="sr-only">'),
      'TenantSwitcher collapsed state must announce errors via a sibling sr-only status span'
    );
    assert.ok(
      !tenantSwitcherSrc.includes('<div className="relative w-full px-1" onKeyDown={handleListboxKeyDown}>'),
      'TenantSwitcher must not attach handleListboxKeyDown to the outer non-interactive div'
    );

    assert.ok(
      !/<td[^>]*role="status"/.test(superAdminSrc),
      'SuperAdminDashboard must not override <td> with role="status"'
    );
    assert.ok(
      /<td colSpan=\{4\}[^>]*>\s*<span role="status" aria-live="polite">\s*Querying diagnostics data…\s*<\/span>\s*<\/td>/.test(superAdminSrc),
      'SuperAdminDashboard must wrap loading message in <span role="status" aria-live="polite"> inside <td>'
    );
    assert.ok(
      /<td colSpan=\{4\}[^>]*>\s*<span role="status" aria-live="polite">\s*Diagnostics log unavailable\. No request data was recorded\.\s*<\/span>\s*<\/td>/.test(superAdminSrc),
      'SuperAdminDashboard must wrap error message in <span role="status" aria-live="polite"> inside <td>'
    );

    assert.ok(!JSX_A11Y_LEGACY_ALLOWLIST.includes('src/components/TenantSwitcher.tsx'));
    assert.ok(!JSX_A11Y_LEGACY_ALLOWLIST.includes('src/components/valuation/ComparableSalesPanel.tsx'));
    assert.ok(!JSX_A11Y_LEGACY_ALLOWLIST.includes('src/pages/app/SuperAdminDashboard.tsx'));
  });
});
