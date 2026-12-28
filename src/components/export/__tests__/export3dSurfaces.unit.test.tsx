/**
 * ============================================================
 * FILE: src/components/export/__tests__/export3dSurfaces.unit.test.tsx
 * PURPOSE:
 *   JSDOM + React 19 UI wiring tests verifying 3D DXF, glTF 2.0, and
 *   Wavefront OBJ export controls across Parcel3DMassingCard,
 *   SiteAssemblyStudio, and ExportChoiceDialog.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { Parcel3DMassingCard } from '@/components/map/Parcel3DMassingCard';
import { SiteAssemblyStudio } from '@/components/map/SiteAssemblyStudio';
import { ExportChoiceDialog, type ExportFormat, type ExportMode, type ExportConfirmOptions } from '@/components/export/ExportChoiceDialog';
import type { AssembledParcel } from '@/types/siteAssembly';
import type { ErfRecord } from '@/types/spatial';

const CAPE_TOWN_RING: [number, number][] = [
  [18.4235, -33.9245],
  [18.4240, -33.9245],
  [18.4240, -33.9250],
  [18.4235, -33.9250],
  [18.4235, -33.9245],
];

const ADJACENT_RING: [number, number][] = [
  [18.4240, -33.9245],
  [18.4245, -33.9245],
  [18.4245, -33.9250],
  [18.4240, -33.9250],
  [18.4240, -33.9245],
];

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'HTMLFormElement',
    'SVGElement',
    'Element',
    'Node',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of globals) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
  }

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  g.IS_REACT_ACT_ENVIRONMENT = true;

  // Capture downloadBlob calls by intercepting URL.createObjectURL + anchor.click
  const downloads: Array<{ filename: string; blob: Blob }> = [];
  const blobByUrl = new Map<string, Blob>();
  let urlCounter = 0;

  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  URL.createObjectURL = ((blob: Blob) => {
    const id = `blob:test-${++urlCounter}`;
    blobByUrl.set(id, blob);
    return id;
  }) as typeof URL.createObjectURL;
  URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;

  const origCreateElement = dom.window.document.createElement.bind(dom.window.document);
  dom.window.document.createElement = ((tagName: string, options?: ElementCreationOptions) => {
    const el = origCreateElement(tagName, options);
    if (tagName.toLowerCase() === 'a') {
      (el as HTMLAnchorElement).click = () => {
        const href = el.getAttribute('href') ?? '';
        const filename = el.getAttribute('download') ?? '';
        const blob = blobByUrl.get(href);
        if (blob) {
          downloads.push({ filename, blob });
        }
      };
    }
    return el;
  }) as typeof dom.window.document.createElement;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    downloads,
    cleanup: () => {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      for (const [key, val] of saved.entries()) {
        (globalThis as Record<string, unknown>)[key] = val;
      }
      dom.window.close();
    },
  };
}

describe('3D Export UI Surface Wiring Tests', () => {
  test('1. Parcel3DMassingCard triggers 3D DXF, glTF, and OBJ downloads via downloadBlob', async () => {
    const { dom, container, downloads, cleanup } = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(container);

    const sampleErf = {
      id: 'erf-1029',
      erfNumber: '1029',
      zoning: 'GR4',
      areaSqm: 650,
      geometry: {
        type: 'Polygon',
        coordinates: [CAPE_TOWN_RING],
      },
    } as unknown as ErfRecord;

    try {
      await act(async () => {
        root.render(React.createElement(Parcel3DMassingCard, { feature: sampleErf }));
      });

      const dxfBtn = dom.window.document.querySelector('button[aria-label="Export 3D DXF"]') as HTMLButtonElement | null;
      const gltfBtn = dom.window.document.querySelector('button[aria-label="Export glTF 2.0"]') as HTMLButtonElement | null;
      const objBtn = dom.window.document.querySelector('button[aria-label="Export Wavefront OBJ"]') as HTMLButtonElement | null;

      assert.ok(dxfBtn, '3D DXF button must render');
      assert.ok(gltfBtn, 'glTF button must render');
      assert.ok(objBtn, 'OBJ button must render');

      await act(async () => {
        dxfBtn.click();
        await new Promise((r) => setTimeout(r, 30));
      });
      await act(async () => {
        gltfBtn.click();
        await new Promise((r) => setTimeout(r, 30));
      });
      await act(async () => {
        objBtn.click();
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.strictEqual(downloads.length, 3, 'All three 3D export buttons must trigger downloadBlob');
      assert.strictEqual(downloads[0].filename, 'capewise-erf-1029-3d.dxf');
      assert.strictEqual(downloads[1].filename, 'capewise-erf-1029-3d.gltf');
      assert.strictEqual(downloads[2].filename, 'capewise-erf-1029-3d.obj');

      const dxfText = await downloads[0].blob.text();
      const gltfText = await downloads[1].blob.text();
      const objText = await downloads[2].blob.text();

      assert.ok(dxfText.includes('0\n3DFACE\n'), 'Downloaded 3D DXF must contain 3DFACE entities');
      assert.strictEqual(JSON.parse(gltfText).asset.version, '2.0');
      assert.ok(objText.includes('o ERF_1029\n'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });

  test('2. SiteAssemblyStudio footer triggers 3D DXF, glTF, and OBJ downloads for merged assembly', async () => {
    const { dom, container, downloads, cleanup } = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(container);

    const parcels: AssembledParcel[] = [
      {
        id: 'p1',
        erfNumber: '1029',
        suburb: 'Observatory',
        municipality: 'City of Cape Town',
        areaSqm: 500,
        currentZoning: 'SR1',
        currentValuationZar: 3000000,
        geometry: {
          type: 'Feature',
          properties: {},
          geometry: { type: 'Polygon', coordinates: [CAPE_TOWN_RING] },
        },
      },
      {
        id: 'p2',
        erfNumber: '1030',
        suburb: 'Observatory',
        municipality: 'City of Cape Town',
        areaSqm: 500,
        currentZoning: 'SR1',
        currentValuationZar: 3100000,
        geometry: {
          type: 'Feature',
          properties: {},
          geometry: { type: 'Polygon', coordinates: [ADJACENT_RING] },
        },
      },
    ];

    try {
      await act(async () => {
        root.render(
          React.createElement(SiteAssemblyStudio, {
            parcels,
            onRemoveParcel: () => {},
            onClearAssembly: () => {},
          }),
        );
      });

      const dxfBtn = dom.window.document.querySelector('button[aria-label="Export Assembly 3D DXF"]') as HTMLButtonElement | null;
      const gltfBtn = dom.window.document.querySelector('button[aria-label="Export Assembly glTF 2.0"]') as HTMLButtonElement | null;
      const objBtn = dom.window.document.querySelector('button[aria-label="Export Assembly Wavefront OBJ"]') as HTMLButtonElement | null;

      assert.ok(dxfBtn, 'Assembly 3D DXF button must render');
      assert.ok(gltfBtn, 'Assembly glTF button must render');
      assert.ok(objBtn, 'Assembly OBJ button must render');

      await act(async () => {
        dxfBtn.click();
        await new Promise((r) => setTimeout(r, 30));
      });
      await act(async () => {
        gltfBtn.click();
        await new Promise((r) => setTimeout(r, 30));
      });
      await act(async () => {
        objBtn.click();
        await new Promise((r) => setTimeout(r, 30));
      });

      assert.strictEqual(downloads.length, 3, 'All three assembly 3D buttons must trigger downloadBlob');
      assert.ok(downloads[0].filename.endsWith('-3d.dxf'));
      assert.ok(downloads[1].filename.endsWith('-3d.gltf'));
      assert.ok(downloads[2].filename.endsWith('-3d.obj'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });

  test('3. ExportChoiceDialog exposes 3D DXF, glTF, and OBJ by default and invokes onConfirm with selected CRS', async () => {
    const { dom, container, cleanup } = setupDom();
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(container);

    const confirmed: Array<{ mode: ExportMode; format: ExportFormat; options?: ExportConfirmOptions }> = [];

    try {
      await act(async () => {
        root.render(
          React.createElement(ExportChoiceDialog, {
            isOpen: true,
            onClose: () => {},
            onConfirm: (mode, format, options) => {
              confirmed.push({ mode, format, options });
            },
            datasetLabel: 'Cadastre Parcels',
            fullCount: 10,
            filteredCount: 4,
            selectedCount: 2,
          }),
        );
      });

      const buttons = Array.from(dom.window.document.querySelectorAll('button')) as HTMLButtonElement[];
      const localCrsBtn = buttons.find((b) => (b.textContent ?? '').includes('Local [0,0]'));
      assert.ok(localCrsBtn, 'Local [0,0] CRS radio button must render');

      await act(async () => {
        localCrsBtn.click();
      });

      const dxf3dBtn = buttons.find((b) => (b.textContent ?? '').includes('3D DXF'));
      const gltfBtn = buttons.find((b) => (b.textContent ?? '').includes('glTF'));
      const objBtn = buttons.find((b) => (b.textContent ?? '').includes('OBJ'));

      assert.ok(dxf3dBtn, '3D DXF button must render in ExportChoiceDialog');
      assert.ok(gltfBtn, 'glTF button must render in ExportChoiceDialog');
      assert.ok(objBtn, 'OBJ button must render in ExportChoiceDialog');

      await act(async () => {
        dxf3dBtn.click();
        gltfBtn.click();
        objBtn.click();
      });

      assert.deepStrictEqual(
        confirmed.map((c) => [c.mode, c.format, c.options?.dxfCrs]),
        [
          ['selected', 'dxf3d', 'local'],
          ['selected', 'gltf', 'local'],
          ['selected', 'obj', 'local'],
        ],
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });
});
