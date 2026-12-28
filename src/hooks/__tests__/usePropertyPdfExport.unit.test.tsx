/**
 * ============================================================
 * FILE: src/hooks/__tests__/usePropertyPdfExport.unit.test.tsx
 * PURPOSE:
 *   Unit tests for usePropertyPdfExport, resolveParcelExportLngLat, and
 *   PropertyOverviewCard busy state, verifying missing-coordinate blocking,
 *   re-entrancy locking, isExporting transitions, and destructive error toasts.
 *
 * RESPONSIBILITIES:
 *   - Verify missing, Null-Island, and out-of-bounds coordinates emit a
 *     destructive toast without invoking the PDF exporter
 *   - Verify rapid duplicate clicks execute only once and toggle isExporting
 *   - Verify rejected exports clear isExporting and emit a destructive toast
 *   - Verify successful exports emit a confirmation toast with validated lngLat
 *   - Verify PropertyOverviewCard disables Export Report button when isExporting
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/hooks/usePropertyPdfExport.ts and
 *   PropertyOverviewCard export button busy state.
 *
 * KEY ELEMENTS:
 *   - JSDOM React 19 harness for usePropertyPdfExport + useToast
 *   - resolveParcelExportLngLat unit assertions
 *   - PropertyOverviewCard static markup assertion for isExporting
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, react-dom/server, jsdom, node:test, node:assert/strict
 *   - ../usePropertyPdfExport, @/components/ui/useToast, @/components/property/PropertyOverviewCard
 *
 * DATA FLOW:
 *   Input: PropertyPdfExportInput payloads with valid, missing, or rejecting states
 *   Output: Assertions on call counts, isExporting, and emitted toasts
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created unit tests for centralized property PDF export hook.
 *
 * AI AGENT NOTES:
 *   - Run with `npx tsx --test src/hooks/__tests__/usePropertyPdfExport.unit.test.tsx`.
 * ============================================================
 */

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveParcelExportLngLat,
  usePropertyPdfExport,
  type PropertyPdfExportInput,
} from '../usePropertyPdfExport';
import { useToast } from '@/components/ui/useToast';
import { PropertyOverviewCard } from '@/components/property/PropertyOverviewCard';
import type { PropertyPDFData } from '@/utils/pdfGenerator';
import type { ParcelRecord } from '@/types/domain';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const globalObj = globalThis as unknown as {
    window?: unknown;
    document?: unknown;
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  };
  const prevWindow = globalObj.window;
  const prevDocument = globalObj.document;
  globalObj.window = dom.window;
  globalObj.document = dom.window.document;
  globalObj.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      globalObj.window = prevWindow;
      globalObj.document = prevDocument;
    },
  };
}

test('resolveParcelExportLngLat extracts valid coordinates and rejects Null Island or missing data', () => {
  assert.deepEqual(
    resolveParcelExportLngLat({ center: { lng: 18.4142, lat: -33.9361 } }),
    [18.4142, -33.9361],
  );
  assert.deepEqual(
    resolveParcelExportLngLat({ centroidLng: 18.472, centroidLat: -34.058 }),
    [18.472, -34.058],
  );
  assert.equal(resolveParcelExportLngLat({ center: { lng: 0, lat: 0 } }), null);
  assert.equal(resolveParcelExportLngLat({ centroidLng: 0, centroidLat: 0 }), null);
  assert.equal(resolveParcelExportLngLat({}), null);
  assert.equal(resolveParcelExportLngLat(null), null);
});

test('usePropertyPdfExport blocks missing or Null-Island coordinates with a destructive toast without calling exporter', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  let exportCalls = 0;
  let latestExport!: (input: PropertyPdfExportInput) => Promise<boolean>;
  let latestIsExporting = false;
  let latestToasts: Array<{ title?: React.ReactNode; description?: React.ReactNode; variant?: string }> = [];

  function Harness() {
    const { toasts } = useToast();
    latestToasts = toasts as any;
    const { exportPropertyPdf, isExporting } = usePropertyPdfExport({
      onExport: async () => {
        exportCalls += 1;
      },
    });
    latestExport = exportPropertyPdf;
    latestIsExporting = isExporting;
    return React.createElement('button', { disabled: isExporting }, 'Export');
  }

  try {
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    for (const badCoord of [null, undefined, [0, 0], { lng: 0, lat: 0 }, [999, -33.9]]) {
      let ok = true;
      await act(async () => {
        ok = await latestExport({
          erfNumber: '1042',
          suburb: 'Sea Point',
          zoningCode: 'GR4',
          lngLat: badCoord,
        });
      });
      assert.equal(ok, false);
    }

    assert.equal(exportCalls, 0, 'exporter must never be invoked for invalid coordinates');
    assert.equal(latestIsExporting, false);
    const destructive = latestToasts.find(
      (t) => t.variant === 'destructive' && String(t.title).toLowerCase().includes('coordinates'),
    );
    assert.ok(destructive, 'expected destructive toast explaining coordinates are unavailable');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('usePropertyPdfExport prevents re-entrant clicks, toggles isExporting, and emits success toast', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  const receivedPayloads: PropertyPDFData[] = [];
  let resolveExport!: () => void;
  let latestExport!: (input: PropertyPdfExportInput) => Promise<boolean>;
  let latestIsExporting = false;
  let latestToasts: Array<{ title?: React.ReactNode; description?: React.ReactNode; variant?: string }> = [];

  function Harness() {
    const { toasts } = useToast();
    latestToasts = toasts as any;
    const { exportPropertyPdf, isExporting } = usePropertyPdfExport({
      onExport: async (payload) => {
        receivedPayloads.push(payload);
        return new Promise<void>((resolve) => {
          resolveExport = resolve;
        });
      },
    });
    latestExport = exportPropertyPdf;
    latestIsExporting = isExporting;
    return React.createElement('button', { disabled: isExporting }, isExporting ? 'Exporting...' : 'Export');
  }

  try {
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    assert.equal(latestIsExporting, false);

    let p1!: Promise<boolean>;
    let p2!: Promise<boolean>;
    await act(async () => {
      p1 = latestExport({
        erfNumber: '2048',
        suburb: 'Gardens',
        zoningCode: 'SR1',
        lngLat: { lng: 18.414, lat: -33.936 },
      });
      p2 = latestExport({
        erfNumber: '2048',
        suburb: 'Gardens',
        zoningCode: 'SR1',
        lngLat: { lng: 18.414, lat: -33.936 },
      });
    });

    assert.equal(receivedPayloads.length, 1, 'duplicate click must be blocked synchronously');
    assert.deepEqual(receivedPayloads[0].lngLat, [18.414, -33.936]);
    assert.equal(latestIsExporting, true, 'isExporting must be true while export is in flight');
    assert.equal(await p2, false, 're-entrant call must return false');

    await act(async () => {
      resolveExport();
      const firstResult = await p1;
      assert.equal(firstResult, true);
    });

    assert.equal(latestIsExporting, false, 'isExporting must clear after completion');
    const successToast = latestToasts.find(
      (t) => t.title === 'Report generated' && t.variant === 'default',
    );
    assert.ok(successToast, 'expected success toast after export completes');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('usePropertyPdfExport clears isExporting and emits destructive toast when export rejects', async () => {
  const { container, cleanup } = setupDom();
  const root = createRoot(container);

  let latestExport!: (input: PropertyPdfExportInput) => Promise<boolean>;
  let latestIsExporting = false;
  let latestToasts: Array<{ title?: React.ReactNode; description?: React.ReactNode; variant?: string }> = [];

  function Harness() {
    const { toasts } = useToast();
    latestToasts = toasts as any;
    const { exportPropertyPdf, isExporting } = usePropertyPdfExport({
      onExport: async () => {
        throw new Error('Network offline while generating PDF');
      },
    });
    latestExport = exportPropertyPdf;
    latestIsExporting = isExporting;
    return React.createElement('button', { disabled: isExporting }, 'Export');
  }

  try {
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    let ok = true;
    await act(async () => {
      ok = await latestExport({
        erfNumber: '3096',
        suburb: 'Woodstock',
        zoningCode: 'MU2',
        lngLat: [18.445, -33.927],
      });
    });

    assert.equal(ok, false);
    assert.equal(latestIsExporting, false, 'isExporting must reset after rejection');
    const errorToast = latestToasts.find(
      (t) =>
        t.variant === 'destructive' &&
        t.title === 'PDF export failed' &&
        String(t.description).includes('Network offline while generating PDF'),
    );
    assert.ok(errorToast, 'expected destructive toast on rejected export');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});

test('PropertyOverviewCard disables Export Report button and displays busy state when isExporting is true', () => {
  const mockErf: ParcelRecord = {
    id: 'C01600070000102900000',
    erfNumber: '1029',
    suburb: 'Milnerton',
    allotmentArea: 'Milnerton',
    zoning: 'SR1',
    center: { lng: 18.4912, lat: -33.9249 },
    areaSqm: 500,
  };

  const busyHtml = renderToStaticMarkup(
    React.createElement(PropertyOverviewCard, { feature: mockErf, isExporting: true }),
  );
  assert.ok(busyHtml.includes('Exporting...'), 'expected Exporting... label when busy');
  assert.ok(busyHtml.includes('aria-busy="true"'), 'expected aria-busy="true" when busy');
  assert.ok(busyHtml.includes('disabled=""'), 'expected disabled attribute when busy');

  const idleHtml = renderToStaticMarkup(
    React.createElement(PropertyOverviewCard, { feature: mockErf, isExporting: false }),
  );
  assert.ok(idleHtml.includes('Export Report'), 'expected Export Report label when idle');
});
