/**
 * ============================================================
 * FILE: src/components/valuation/__tests__/ComparableSalesEvidenceEditor.unit.test.tsx
 * PURPOSE:
 *   Unit tests for ComparableSalesEvidenceEditor verifying cadastre
 *   template prefill (without inventing sale prices, dates, or street
 *   addresses), validation of required verified sale fields, and manual
 *   add/edit/remove workflows.
 *
 * RESPONSIBILITIES:
 *   - Verify cadastreCandidateToDraft preserves real geometry/identifiers
 *     and leaves salePriceZar, saleDate, and evidenceSource blank
 *   - Verify validateComparableDraft rejects incomplete comparable entries
 *   - Verify interactive template prefill, save, edit, and remove in JSDOM
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for the shared MPRA Section 49 comparable sales
 *   evidence editor consumed by ValuationAppealsPage and ValuationAppealStudioDrawer.
 *
 * DEPENDENCIES:
 *   - react, react-dom/client, jsdom, node:test, node:assert/strict
 *   - ../ComparableSalesEvidenceEditor
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created unit test suite for ComparableSalesEvidenceEditor.
 * ============================================================
 */

import React, { act, useState } from 'react';
import { JSDOM } from 'jsdom';
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ComparableSalesEvidenceEditor,
  cadastreCandidateToDraft,
  validateComparableDraft,
  createEmptyComparableDraft,
} from '../ComparableSalesEvidenceEditor';
import type { CadastreComparable } from '@/hooks/useCadastreComparables';
import type { ComparableAppealEvidence } from '@/types/valuationAppeal';
import { DataConfidenceTier } from '@/types/confidence';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    Node: globalThis.Node,
    Event: globalThis.Event,
    HTMLElement: globalThis.HTMLElement,
    HTMLInputElement: globalThis.HTMLInputElement,
  };
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    Node: dom.window.Node,
    Event: dom.window.Event,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    IS_REACT_ACT_ENVIRONMENT: true,
  });

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => Object.assign(globalThis, prev),
  };
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    globalThis.HTMLInputElement.prototype,
    'value'
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new globalThis.Event('input', { bubbles: true }));
  input.dispatchEvent(new globalThis.Event('change', { bubbles: true }));
}

const SAMPLE_CANDIDATE: CadastreComparable = {
  id: 'cad-1048',
  erfNumber: '1048',
  address: null, // Intentionally absent in cadastre — must not be invented
  displayLabel: 'Erf 1048',
  suburb: 'Claremont',
  zoning: 'SR1',
  zoningCode: 'SR1',
  areaSqm: 642,
  valuationZar: null,
  pricePerSqm: null,
  lastSalePrice: null,
  transferDate: null,
  distanceMeter: 215,
  score: 84,
  zoningMatch: true,
  zoningMatchStatus: 'Exact Match',
  areaDeltaPercent: 4.2,
  valVariancePercent: null,
  scoreBreakdown: { zoning: 30, area: 22, valuation: 15, proximity: 17 },
  valuationProvenance: { tier: DataConfidenceTier.ESTIMATED, source: 'Unverified' },
  deedsProvenance: { tier: DataConfidenceTier.ESTIMATED, source: 'Not in open data' },
  source: 'offline_cadastre',
  lng: 18.466,
  lat: -33.982,
};

test('cadastreCandidateToDraft prefills real geometry/erf without fabricating street address, sale price, date, or source', () => {
  const draft = cadastreCandidateToDraft(SAMPLE_CANDIDATE, 'Claremont');
  assert.equal(draft.erfNumber, '1048');
  assert.equal(draft.address, '');
  assert.equal(draft.suburb, 'Claremont');
  assert.equal(draft.extentM2, '642');
  assert.equal(draft.distanceMeters, '215');
  assert.equal(draft.salePriceZar, '');
  assert.equal(draft.saleDate, '');
  assert.equal(draft.evidenceSource, '');
});

test('validateComparableDraft rejects missing price, date, and evidence source', () => {
  const empty = createEmptyComparableDraft('Claremont');
  const res = validateComparableDraft(empty);
  assert.equal(res.isValid, false);
  assert.ok(res.errors.erfNumber);
  assert.ok(res.errors.salePriceZar);
  assert.ok(res.errors.saleDate);
  assert.ok(res.errors.extentM2);
  assert.ok(res.errors.evidenceSource);
});

test('interactive workflow: template prefill requires verified fields, then saves and removes row', async () => {
  const { container, cleanup } = setupDom();
  const { createRoot } = await import('react-dom/client');
  let latestComparables: ComparableAppealEvidence[] = [];

  function Harness() {
    const [items, setItems] = useState<ComparableAppealEvidence[]>([]);
    latestComparables = items;
    return (
      <ComparableSalesEvidenceEditor
        subjectParcel={{
          erfNumber: '1042',
          suburb: 'Claremont',
          coordinates: [18.465, -33.981],
          areaSqm: 620,
          zoning: 'SR1',
          municipalValuationZar: 3800000,
        }}
        comparables={items}
        onChange={setItems}
        cadastreSuggestionsOverride={[SAMPLE_CANDIDATE]}
        enableRemoteFallback={false}
      />
    );
  }

  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(<Harness />);
    });

    assert.ok(
      container.textContent?.includes('No verified comparable sales attached yet.'),
      'Should start with empty comparable sales state'
    );

    // Click "Use Template" on nearby cadastre parcel
    const useTemplateBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find(
      (b) => b.textContent?.trim() === 'Use Template'
    );
    assert.ok(useTemplateBtn, 'Use Template button must be rendered');
    await act(async () => {
      useTemplateBtn.click();
    });

    // Attempting to save without price/date/source must fail and display alerts
    const findSaveBtn = () =>
      (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        b.textContent?.includes('Save Comparable')
      );
    const saveBtn = findSaveBtn();
    assert.ok(saveBtn, 'Save Comparable button must be rendered');
    await act(async () => {
      saveBtn.click();
    });
    assert.equal(latestComparables.length, 0, 'Incomplete comparable must not be saved');
    assert.ok(container.querySelectorAll('[role="alert"]').length >= 3, 'Validation alerts must appear');

    // Fill verified sale price, transfer date, and evidence source
    const salePriceInput = container.querySelector('input[placeholder="e.g. 2450000"]') as HTMLInputElement;
    const saleDateInput = container.querySelector('input[type="date"]') as HTMLInputElement;
    const sourceInput = container.querySelector('input[placeholder*="Deeds Office"]') as HTMLInputElement;
    assert.ok(salePriceInput && saleDateInput && sourceInput, 'Verified sale inputs must exist');

    await act(async () => {
      setInputValue(salePriceInput, '3150000');
      setInputValue(saleDateInput, '2025-03-10');
      setInputValue(sourceInput, 'Deeds Transfer T4412/2025');
    });

    await act(async () => {
      findSaveBtn()?.click();
    });

    assert.equal(latestComparables.length, 1, 'Valid comparable must be saved');
    assert.equal(latestComparables[0].erfNumber, '1048');
    assert.equal(latestComparables[0].salePriceZar, 3150000);
    assert.equal(latestComparables[0].extentM2, 642);
    assert.equal(latestComparables[0].distanceMeters, 215);
    assert.equal(latestComparables[0].evidenceSource, 'Deeds Transfer T4412/2025');
    assert.equal(latestComparables[0].selected, true);

    // Remove row
    const removeBtn = container.querySelector('button[aria-label="Remove comparable Erf 1048"]') as HTMLButtonElement;
    assert.ok(removeBtn, 'Remove button must exist');
    await act(async () => {
      removeBtn.click();
    });
    assert.equal(latestComparables.length, 0, 'Comparable must be removed');
  } finally {
    await act(async () => {
      root.unmount();
    });
    cleanup();
  }
});
