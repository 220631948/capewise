/**
 * ============================================================
 * FILE: src/components/rates/__tests__/RatesCalculatorPanel.export.unit.test.tsx
 * PURPOSE:
 *   Component regression tests for RatesCalculatorPanel covering CSV/PDF
 *   exports in both workspace and editorial variants, bounded multi-snapshot
 *   localStorage persistence, legacy single-object snapshot migration,
 *   corrupt JSON recovery, and snapshot removal.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';

describe('RatesCalculatorPanel Exports & Multi-Snapshot Comparison', () => {
  it('supports CSV/PDF export in editorial and workspace variants plus multi-snapshot comparison & removal', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/rates',
    });

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

    g.window = dom.window;
    g.document = dom.window.document;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const downloads: Array<{ filename: string; type: string; size: number }> = [];
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    let lastBlob: Blob | null = null;
    URL.createObjectURL = (obj: Blob | MediaSource) => {
      if (obj instanceof Blob) lastBlob = obj;
      return 'blob:rates-test-url';
    };
    URL.revokeObjectURL = () => {};

    const origClick = dom.window.HTMLAnchorElement.prototype.click;
    dom.window.HTMLAnchorElement.prototype.click = function clickSpy(this: HTMLAnchorElement) {
      downloads.push({
        filename: this.getAttribute('download') || '',
        type: lastBlob?.type || '',
        size: lastBlob?.size || 0,
      });
    };

    const { createRoot } = await import('react-dom/client');
    const { RatesCalculatorPanel, readRatesSnapshots } = await import(
      '@/components/rates/RatesCalculatorPanel'
    );

    // 1. Corrupt localStorage JSON must not throw
    dom.window.localStorage.setItem('capewise:rates-snapshot:999', '{broken-json');
    assert.deepStrictEqual(readRatesSnapshots('999'), []);

    // 2. Legacy single-object snapshot format migrates cleanly
    dom.window.localStorage.setItem(
      'capewise:rates-snapshot:777',
      JSON.stringify({
        marketValueZar: 3_000_000,
        category: 'residential',
        monthlyRatesZar: 1390,
        savedAt: '2026-12-01T00:00:00.000Z',
      })
    );
    const migrated = readRatesSnapshots('777');
    assert.strictEqual(migrated.length, 1);
    assert.strictEqual(migrated[0].marketValueZar, 3_000_000);

    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      // Render workspace variant for erf 777
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(RatesCalculatorPanel, {
              variant: 'workspace',
              erfNumber: '777',
              initialValuationZar: 4_500_000,
            })
          )
        );
      });

      // Migrated snapshot should already be visible in comparison strip
      assert.ok(
        container.textContent?.includes('Saved Snapshots (1/5)'),
        'Migrated legacy snapshot must appear in saved snapshots strip'
      );

      const findBtn = (label: string) =>
        (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          (b.textContent || '').includes(label)
        );

      // Save second snapshot
      const saveBtn = findBtn('Save Estimate Snapshot');
      assert.ok(saveBtn);
      await act(async () => {
        saveBtn.click();
      });

      assert.ok(
        container.textContent?.includes('Saved Snapshots (2/5)'),
        'Saving must append to bounded snapshot list'
      );

      // Export CSV and PDF
      const csvBtn = findBtn('Export CSV');
      const pdfBtn = findBtn('Export PDF');
      assert.ok(csvBtn && pdfBtn, 'Export CSV and Export PDF buttons must render');

      await act(async () => {
        csvBtn.click();
      });
      assert.ok(
        downloads.some((d) => d.filename.endsWith('.csv') && d.size > 100),
        'Export CSV must trigger .csv Blob download'
      );

      await act(async () => {
        pdfBtn.click();
        await new Promise((resolve) => setTimeout(resolve, 150));
      });
      assert.ok(
        downloads.some((d) => d.filename.endsWith('.pdf') && d.type === 'application/pdf' && d.size > 800),
        'Export PDF must trigger .pdf Blob download'
      );

      // Remove one snapshot
      const removeBtn = container.querySelector(
        'button[aria-label^="Remove saved snapshot"]'
      ) as HTMLButtonElement | null;
      assert.ok(removeBtn, 'Snapshot remove button must have accessible aria-label');
      await act(async () => {
        removeBtn.click();
      });
      assert.ok(
        container.textContent?.includes('Saved Snapshots (1/5)'),
        'Removing a snapshot must decrement the comparison list'
      );

      // Render editorial variant and verify Export CSV + Export PDF are present
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(RatesCalculatorPanel, {
              variant: 'editorial',
              initialValuationZar: 2_500_000,
            })
          )
        );
      });
      assert.ok(findBtn('Export CSV'), 'Editorial variant must render Export CSV');
      assert.ok(findBtn('Export PDF'), 'Editorial variant must render Export PDF');
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.window.HTMLAnchorElement.prototype.click = origClick;
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      g.window = prevWindow;
      g.document = prevDocument;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
