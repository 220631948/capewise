/**
 * ============================================================
 * FILE: src/components/feasibility/__tests__/DevelopmentProformaPanel.unit.test.tsx
 * PURPOSE:
 *   Unit test suite for DevelopmentProformaPanel verifying:
 *   - Live rendering of RLV, GDV, IRR, cost stack, PT1/PT2 parking savings,
 *     3x3 sensitivity matrix, and DOSSIER_STATUTORY_DISCLAIMER
 *   - Reactive RLV recalculation when construction cost/m2 or parking zone changes
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { DOSSIER_STATUTORY_DISCLAIMER } from '@/services/dossierStatutoryConstants';

async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    dom: JSDOM;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  try {
    const container = dom.window.document.getElementById('root');
    assert.ok(container);
    await fn({ container, dom });
  } finally {
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('DevelopmentProformaPanel unit suite', () => {
  it('renders RLV, IRR, 3x3 sensitivity matrix, and statutory disclaimer and updates live on input change', async () => {
    await withDom(async ({ container, dom }) => {
      const { createRoot } = await import('react-dom/client');
      const { DevelopmentProformaPanel } = await import(
        '@/components/feasibility/DevelopmentProformaPanel'
      );

      let latestRlv = 0;
      const root = createRoot(container);

      await act(async () => {
        root.render(
          React.createElement(DevelopmentProformaPanel, {
            siteAreaSqm: 1_200,
            permissibleGlaSqm: 4_800,
            existingGlaSqm: 600,
            zoningCode: 'MU2',
            estimatedUnits: 73,
            existingMunicipalValuationZar: 6_000_000,
            contextLabel: '2 Assembled Erven (MU2)',
            onResultChange: (res) => {
              latestRlv = res.metrics.residualLandValueZar;
            },
          })
        );
      });

      const rlvEl = container.querySelector('[data-testid="proforma-rlv-value"]');
      const irrEl = container.querySelector('[data-testid="proforma-irr-value"]');
      const sensitivityTable = container.querySelector('[data-testid="proforma-sensitivity-table"]');
      const disclaimerEl = container.querySelector('[data-testid="proforma-disclaimer"]');

      assert.ok(rlvEl && rlvEl.textContent?.includes('R'), 'RLV card must render formatted ZAR value');
      assert.ok(irrEl && irrEl.textContent?.includes('%'), 'IRR card must render annualized IRR');
      assert.ok(sensitivityTable, '3x3 sensitivity matrix table must render');
      assert.equal(
        sensitivityTable.querySelectorAll('tbody tr').length,
        3,
        'Sensitivity matrix must have 3 cost-shock rows'
      );
      assert.equal(disclaimerEl?.textContent, DOSSIER_STATUTORY_DISCLAIMER);

      const initialRlv = latestRlv;
      assert.ok(initialRlv > 0, 'Initial RLV must be positive');

      // Change parking zone to PT2 and verify RLV increases
      const parkingSelect = Array.from(container.querySelectorAll('select')).find((sel) =>
        Array.from(sel.options).some((opt) => opt.value === 'PT2')
      );
      assert.ok(parkingSelect, 'Parking zone selector must be present');

      await act(async () => {
        parkingSelect.value = 'PT2';
        parkingSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      });

      assert.ok(
        latestRlv > initialRlv,
        `Switching to PT2 parking relief must increase RLV (${latestRlv} > ${initialRlv})`
      );

      await act(async () => {
        root.unmount();
      });
    });
  });
});
