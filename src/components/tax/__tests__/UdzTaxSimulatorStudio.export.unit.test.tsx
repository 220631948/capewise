/**
 * ============================================================
 * FILE: src/components/tax/__tests__/UdzTaxSimulatorStudio.export.unit.test.tsx
 * PURPOSE:
 *   Component regression tests for UdzTaxSimulatorStudio verifying
 *   Export CSV, Export PDF, and Compare Scenario pinning up to 3 scenarios
 *   with side-by-side comparison table rendering.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';

describe('UdzTaxSimulatorStudio Exports & Scenario Pinning', () => {
  it('pins up to 3 scenarios in a side-by-side comparison table and exports CSV and PDF', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/app/map',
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
      return 'blob:udz-test-url';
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
    const { UdzTaxSimulatorStudio } = await import('@/components/tax/UdzTaxSimulatorStudio');
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(UdzTaxSimulatorStudio, {
            initialCapexZar: 10_000_000,
            initialProjectType: 'refurbishment',
            coord: null,
          })
        );
      });

      const findBtn = (label: string) =>
        (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          (b.textContent || '').includes(label)
        );

      const findRadio = (label: string): HTMLInputElement | undefined => {
        const optionLabel = (Array.from(container.querySelectorAll('label')) as HTMLLabelElement[]).find((l) =>
          (l.textContent || '').includes(label)
        );
        return optionLabel?.querySelector('input[type="radio"]') ?? undefined;
      };

      const compareBtn = findBtn('Compare Scenario');
      const csvBtn = findBtn('Export CSV');
      const pdfBtn = findBtn('Export PDF');

      assert.ok(compareBtn, 'Compare Scenario button must render');
      assert.ok(csvBtn, 'Export CSV button must render');
      assert.ok(pdfBtn, 'Export PDF button must render');

      // Pin 3 scenarios (refurbishment, new_erection, low_cost_residential)
      await act(async () => {
        compareBtn.click();
      });

      const newErectionRadio = findRadio('New Building Erection');
      assert.ok(newErectionRadio);
      await act(async () => {
        newErectionRadio.click();
      });
      await act(async () => {
        findBtn('Compare Scenario')?.click();
      });

      const lowCostRadio = findRadio('Low-Cost Residential');
      assert.ok(lowCostRadio);
      await act(async () => {
        lowCostRadio.click();
      });
      await act(async () => {
        findBtn('Compare Scenario')?.click();
      });

      // Verify comparison table renders 3 rows and button disables at cap
      const comparisonRegion = container.querySelector('[aria-label="Pinned UDZ scenarios comparison"]');
      assert.ok(comparisonRegion, 'Pinned UDZ scenarios comparison table must render');
      const rows = comparisonRegion.querySelectorAll('tbody tr');
      assert.strictEqual(rows.length, 3, 'Must pin up to 3 scenarios');

      const cappedCompareBtn = findBtn('Compare (3/3)');
      assert.ok(cappedCompareBtn?.disabled, 'Compare button must disable once 3 scenarios are pinned');

      // Trigger CSV and PDF exports with pinned scenarios + null eligibility
      await act(async () => {
        csvBtn.click();
      });
      assert.ok(
        downloads.some((d) => d.filename.endsWith('.csv') && d.size > 200),
        'UDZ Export CSV must trigger a non-empty .csv download'
      );

      await act(async () => {
        pdfBtn.click();
        await new Promise((resolve) => setTimeout(resolve, 150));
      });
      assert.ok(
        downloads.some((d) => d.filename.endsWith('.pdf') && d.type === 'application/pdf' && d.size > 900),
        'UDZ Export PDF must trigger a non-empty .pdf download'
      );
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
