/**
 * ============================================================
 * FILE: src/components/map/__tests__/AddLayerDialog.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying AddLayerDialog renders GeoJSON upload validation
 *   results inside a `role="status"` live region and never auto-closes
 *   the dialog via a `setTimeout` timer after upload succeeds (WCAG 2.2
 *   SC 2.2.1 G198, SC 4.1.3 ARIA22).
 *
 * RESPONSIBILITIES:
 *   - Submit a GeoJSON upload in jsdom with mocked `/api/import/gis/normalize`
 *   - Verify validation summary appears inside a `role="status"` container
 *   - Verify `onClose` is not called automatically after waiting
 *   - Verify clicking the explicit `Close` button invokes `onClose`
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test protecting AddLayerDialog upload validation
 *   accessibility and persistent review behavior.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/components/map/AddLayerDialog, @/contexts/useProfile
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial unit test suite after removing 4000ms auto-close timer.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';

const mockProfileValue: ProfileContextValue = {
  profile: {
    uid: 'user-1',
    fullName: 'Planner',
    role: 'tenant_admin',
    tenantId: 'tenant-1',
    defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
    defaultZoom: 14,
    defaultBasemap: 'streets',
    theme: 'light',
  },
  loading: false,
  error: null,
  updateProfile: async () => {},
  isAdmin: true,
  isSuperAdmin: false,
  isTenantAdmin: true,
  browseMode: 'admin',
  toggleBrowseMode: () => {},
  setBrowseMode: () => {},
};

async function withAddLayerDom(
  fn: (ctx: {
    dom: JSDOM;
    onCloseCalls: () => number;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'localStorage',
    'HTMLElement',
    'SVGElement',
    'Element',
    'Node',
    'NodeFilter',
    'HTMLInputElement',
    'HTMLButtonElement',
    'EventTarget',
    'Event',
    'CustomEvent',
    'MouseEvent',
    'KeyboardEvent',
    'FocusEvent',
    'MutationObserver',
    'ResizeObserver',
    'File',
    'FormData',
    'IS_REACT_ACT_ENVIRONMENT',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ] as const;

  const prev: Record<string, unknown> = {};
  for (const key of keys) prev[key] = g[key];

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.FocusEvent = dom.window.FocusEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  const raf = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0) as unknown as number;
  const caf = (id: number) => clearTimeout(id);
  dom.window.requestAnimationFrame = raf;
  dom.window.cancelAnimationFrame = caf;
  g.requestAnimationFrame = raf;
  g.cancelAnimationFrame = caf;

  const { createRoot } = await import('react-dom/client');
  const { AddLayerDialog } = await import('@/components/map/AddLayerDialog');

  let closeCount = 0;
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  await act(async () => {
    root.render(
      React.createElement(
        ProfileContext.Provider,
        { value: mockProfileValue },
        React.createElement(
          MemoryRouter,
          { initialEntries: ['/app/map'] },
          React.createElement(AddLayerDialog, {
            onClose: () => {
              closeCount += 1;
            },
            onAdd: () => {},
          })
        )
      )
    );
  });

  try {
    await fn({ dom, onCloseCalls: () => closeCount });
  } finally {
    await act(async () => {
      root.unmount();
    });
    for (const key of keys) g[key] = prev[key];
    dom.window.close();
  }
}

describe('AddLayerDialog upload validation timing and status region', () => {
  it('renders validation summary in role="status" and stays open until user closes manually', async () => {
    const prevFetch = globalThis.fetch;
    const prevSetTimeout = globalThis.setTimeout;
    const scheduledDelays: number[] = [];

    globalThis.setTimeout = ((cb: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      if (typeof ms === 'number' && ms >= 1000) {
        scheduledDelays.push(ms);
      }
      return prevSetTimeout(cb, ms, ...args);
    }) as typeof setTimeout;

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          layerId: 'layer-123',
          jobId: 'job-456',
          layerName: 'parcels',
          fileName: 'parcels.geojson',
          format: 'geojson',
          crs: { name: 'EPSG:2048', epsg: 'EPSG:2048', reprojected: true, southOriented: true },
          totalFeatureCount: 5,
          validFeatureCount: 5,
          invalidCount: 0,
          validationSummary: {
            total: 5,
            valid: 5,
            missingErfNumber: 1,
            missingMunicipality: 0,
            missingZoning: 0,
            errors: [],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as typeof fetch;

    try {
      await withAddLayerDom(async ({ dom, onCloseCalls }) => {
        const doc = dom.window.document;

        // Switch to Upload File tab
        const uploadTab = (Array.from(doc.querySelectorAll('[role="tab"]')) as HTMLButtonElement[]).find((el) =>
          el.textContent?.includes('Upload File')
        );
        assert.ok(uploadTab, 'Upload File tab should be rendered');

        await act(async () => {
          uploadTab.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0 }));
          uploadTab.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));
        });

        // Select a GeoJSON file
        const fileInput = doc.querySelector('input[type="file"]') as HTMLInputElement | null;
        assert.ok(fileInput, 'Hidden file input should be rendered');

        const file = new File(
          [JSON.stringify({ type: 'FeatureCollection', features: [] })],
          'parcels.geojson',
          { type: 'application/geo+json' }
        );
        Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });

        await act(async () => {
          fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
        });

        // Click Upload & Validate Layer
        const submitBtn = (Array.from(doc.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          b.textContent?.includes('Upload & Validate Layer')
        );
        assert.ok(submitBtn, 'Upload & Validate Layer button should be rendered');
        assert.equal(submitBtn.disabled, false, 'Submit button should be enabled once a file is selected');

        await act(async () => {
          submitBtn.click();
          await Promise.resolve();
          await Promise.resolve();
          await Promise.resolve();
        });

        const statusContainer = doc.querySelector('[role="status"]');
        assert.ok(statusContainer, 'Validation summary must be wrapped in a role="status" container');
        assert.ok(
          statusContainer.textContent?.includes('Upload Successful'),
          'Validation summary should announce Upload Successful'
        );
        assert.ok(
          statusContainer.textContent?.includes('job-456'),
          'Validation summary should display background enrichment job ID'
        );

        assert.deepStrictEqual(
          scheduledDelays,
          [],
          'AddLayerDialog must not schedule any >=1000ms auto-close setTimeout after upload'
        );
        assert.equal(onCloseCalls(), 0, 'Dialog must remain open until manually dismissed');

        // Manually click Close
        const closeBtn = (Array.from(doc.querySelectorAll('button')) as HTMLButtonElement[]).find(
          (b) => b.textContent?.trim() === 'Close'
        );
        assert.ok(closeBtn, 'Manual Close button should be present');
        await act(async () => {
          closeBtn.click();
        });
        assert.equal(onCloseCalls(), 1, 'Clicking Close must dismiss the dialog');
      });
    } finally {
      globalThis.fetch = prevFetch;
      globalThis.setTimeout = prevSetTimeout;
    }
  });
});
