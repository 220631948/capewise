/**
 * ============================================================
 * FILE: src/components/planning/__tests__/StudioScreeningPanel.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying Studio 9 custom pre-screening in
 *   StudioScreeningPanel: editable proposal form controls, server-aligned
 *   numeric bounds validation, POST /api/planning/parcel/:id/pre-screen
 *   submission, inline error handling, Reset Defaults, and abort/reset
 *   when switching or clearing the active parcel.
 *
 * HARNESS: node:test + jsdom + react-dom/client createRoot + act.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM, type DOMWindow } from 'jsdom';
import type { ParcelRecord } from '@/types/domain';
import type { ScreeningAssessment, StudioProvenance } from '@/types/planning';
import {
  StudioScreeningPanel,
  validatePreScreenProposal,
  buildDefaultPreScreenFormValues,
} from '../StudioScreeningPanel';

const PARCEL_101: ParcelRecord = {
  id: 'C01600070000010100000',
  erfNumber: '101',
  allotmentArea: 'Sea Point',
  suburb: 'Sea Point',
  zoning: 'GR4',
  areaSqm: 650,
  center: { lng: 18.389, lat: -33.918 },
};

const PARCEL_202: ParcelRecord = {
  id: 'C01600070000020200000',
  erfNumber: '202',
  allotmentArea: 'Claremont',
  suburb: 'Claremont',
  zoning: 'SR1',
  areaSqm: 900,
  center: { lng: 18.465, lat: -33.985 },
};

const BASELINE_PROVENANCE: StudioProvenance = {
  source: 'CoCT Municipal Planning By-Law (2015) Rule Engine',
  custodian: 'CapeWise Advisory Screening Engine',
  lastUpdated: '2026-12-30',
  version: 'CoCT-MPBL-2024.1',
  availability: 'derived',
};

function makeAssessment(
  parcel: ParcelRecord,
  overrides?: Partial<ScreeningAssessment>,
): ScreeningAssessment {
  return {
    id: `screen-${parcel.id}-1`,
    parcelId: parcel.id,
    erfNumber: parcel.erfNumber,
    proposal: {
      proposedLandUse: 'Residential Multi-Unit',
      estimatedFloorAreaM2: 350,
      estimatedUnits: 3,
      proposedHeightM: 8.5,
      parkingBaysProvided: 3,
      hasHeritageStructure: false,
    },
    overallStatus: 'clear',
    ruleEvaluations: [
      {
        ruleId: 'MPBL-FAR-01',
        ruleName: 'Floor Space Ratio (FAR) Statutory Envelope',
        ruleVersion: '2024.1',
        category: 'zoning_envelope',
        status: 'clear',
        thresholdValue: 'Max 1.5 (975m²)',
        proposedValue: '0.54 (350m²)',
        message: 'Proposed floor area conforms within statutory envelope.',
        policyReference: 'CoCT Municipal Planning By-Law (2015) Item 41',
        recommendedFollowUp: 'Proceed to architectural elevation review.',
      },
    ],
    summaryNarrative: `Proposal for Residential Multi-Unit evaluated against ${parcel.zoning || 'SR1'} zoning rights on Erf ${parcel.erfNumber}. Overall verdict: CLEAR.`,
    advisoryDisclaimer:
      'DISCLAIMER: This automated pre-screening report is an informational planning decision-support tool. It does not constitute formal municipal approval.',
    evaluatedAt: '2026-12-30T10:00:00.000Z',
    datasetVersions: { zoning_scheme: 'CoCT-MPBL-2024.1' },
    tenantId: 'test-tenant',
    ...overrides,
  };
}

function setNativeInputValue(
  win: DOMWindow,
  element: HTMLInputElement | HTMLSelectElement,
  value: string,
) {
  const proto =
    element instanceof win.HTMLSelectElement
      ? win.HTMLSelectElement.prototype
      : win.HTMLInputElement.prototype;
  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
  descriptor?.set?.call(element, value);
  element.dispatchEvent(new win.Event('input', { bubbles: true }));
  element.dispatchEvent(new win.Event('change', { bubbles: true }));
}

async function withDom(
  fn: (ctx: {
    win: DOMWindow;
    container: HTMLElement;
    render: (el: React.ReactElement) => Promise<void>;
    flush: () => Promise<void>;
  }) => Promise<void>,
) {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/planning',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevMutationObserver = (globalThis as Record<string, unknown>).MutationObserver;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const flush = async () => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  };

  const render = async (el: React.ReactElement) => {
    await act(async () => {
      root.render(el);
    });
    await flush();
  };

  try {
    await fn({ win: dom.window, container, render, flush });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).MutationObserver = prevMutationObserver;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('StudioScreeningPanel — Studio 9 Custom Pre-Screening', () => {
  test('validatePreScreenProposal enforces server.ts numeric bounds', () => {
    const valid = validatePreScreenProposal({
      proposedLandUse: 'Mixed-Use',
      estimatedFloorAreaM2: '1200',
      estimatedUnits: '12',
      proposedHeightM: '15',
      parkingBaysProvided: '0',
      hasHeritageStructure: true,
    });
    assert.equal(valid.valid, true);
    assert.deepEqual(valid.proposal, {
      proposedLandUse: 'Mixed-Use',
      estimatedFloorAreaM2: 1200,
      estimatedUnits: 12,
      proposedHeightM: 15,
      parkingBaysProvided: 0,
      hasHeritageStructure: true,
    });

    const outOfBounds = validatePreScreenProposal({
      proposedLandUse: 'Mixed-Use',
      estimatedFloorAreaM2: '100001',
      estimatedUnits: '0',
      proposedHeightM: '151',
      parkingBaysProvided: '-1',
      hasHeritageStructure: false,
    });
    assert.equal(outOfBounds.valid, false);
    assert.equal(outOfBounds.errors.length, 4);
  });

  test('buildDefaultPreScreenFormValues seeds from baseline assessment or parcel defaults', () => {
    const seeded = buildDefaultPreScreenFormValues(PARCEL_101, makeAssessment(PARCEL_101));
    assert.equal(seeded.proposedLandUse, 'Residential Multi-Unit');
    assert.equal(seeded.estimatedFloorAreaM2, '350');
    assert.equal(seeded.estimatedUnits, '3');
    assert.equal(seeded.proposedHeightM, '8.5');
    assert.equal(seeded.parkingBaysProvided, '3');
    assert.equal(seeded.hasHeritageStructure, false);
  });

  test('submits custom proposal to POST /api/planning/parcel/:id/pre-screen and updates verdicts and provenance', async () => {
    await withDom(async ({ win, container, render, flush }) => {
      const requests: Array<{ url: string; method?: string; body?: string }> = [];

      const customAssessment = makeAssessment(PARCEL_101, {
        id: 'screen-custom-101',
        proposal: {
          proposedLandUse: 'Mixed-Use',
          estimatedFloorAreaM2: 1200,
          estimatedUnits: 12,
          proposedHeightM: 15,
          parkingBaysProvided: 10,
          hasHeritageStructure: true,
        },
        overallStatus: 'constraint_identified',
        ruleEvaluations: [
          {
            ruleId: 'MPBL-FAR-01',
            ruleName: 'Floor Space Ratio (FAR) Statutory Envelope',
            ruleVersion: '2024.1',
            category: 'zoning_envelope',
            status: 'constraint_identified',
            thresholdValue: 'Max 1.5 (975m²)',
            proposedValue: '1.85 (1200m²)',
            message: 'Proposed floor area exceeds permissible zoning limit by 225m².',
            policyReference: 'CoCT Municipal Planning By-Law (2015) Item 41',
            recommendedFollowUp: 'Requires formal Departure Application under Section 42(b).',
          },
        ],
        summaryNarrative:
          'Proposal for Mixed-Use evaluated against GR4 zoning rights on Erf 101. Overall verdict: CONSTRAINT IDENTIFIED.',
      });

      const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        requests.push({
          url: String(input),
          method: init?.method,
          body: typeof init?.body === 'string' ? init.body : undefined,
        });
        return new Response(JSON.stringify({ success: true, assessment: customAssessment }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as unknown as typeof fetch;

      await render(
        React.createElement(StudioScreeningPanel, {
          activeParcel: PARCEL_101,
          selectedGeography: 'Sea Point',
          baselineAssessment: makeAssessment(PARCEL_101),
          baselineProvenance: BASELINE_PROVENANCE,
          onInspectZoningOnMap: () => {},
          renderProvenanceBar: (p) =>
            React.createElement('div', { 'data-testid': 'provenance' }, p?.availability ?? 'none'),
          fetchFn: mockFetch,
        }),
      );

      // Verify all 6 editable controls exist
      const landUseSelect = container.querySelector('#prescreen-land-use-select') as HTMLSelectElement;
      const floorAreaInput = container.querySelector('#prescreen-floor-area-input') as HTMLInputElement;
      const unitsInput = container.querySelector('#prescreen-units-input') as HTMLInputElement;
      const heightInput = container.querySelector('#prescreen-height-input') as HTMLInputElement;
      const parkingInput = container.querySelector('#prescreen-parking-input') as HTMLInputElement;
      const heritageCheckbox = container.querySelector('#prescreen-heritage-checkbox') as HTMLInputElement;
      assert.ok(landUseSelect && floorAreaInput && unitsInput && heightInput && parkingInput && heritageCheckbox);

      // Edit proposal values
      await act(async () => {
        setNativeInputValue(win, landUseSelect, 'Mixed-Use');
        setNativeInputValue(win, floorAreaInput, '1200');
        setNativeInputValue(win, unitsInput, '12');
        setNativeInputValue(win, heightInput, '15');
        setNativeInputValue(win, parkingInput, '10');
        heritageCheckbox.click();
      });

      // Submit form
      const form = container.querySelector('form')!;
      await act(async () => {
        form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      });
      await flush();

      assert.equal(requests.length, 1);
      assert.equal(requests[0].url, `/api/planning/parcel/${encodeURIComponent(PARCEL_101.id)}/pre-screen`);
      assert.equal(requests[0].method, 'POST');
      assert.deepEqual(JSON.parse(requests[0].body!), {
        proposal: {
          proposedLandUse: 'Mixed-Use',
          estimatedFloorAreaM2: 1200,
          estimatedUnits: 12,
          proposedHeightM: 15,
          parkingBaysProvided: 10,
          hasHeritageStructure: true,
        },
      });

      // Updated verdict, rule message, provenance, and disclaimer are rendered
      assert.ok(container.textContent?.includes('CONSTRAINT IDENTIFIED'));
      assert.ok(container.textContent?.includes('exceeds permissible zoning limit by 225m²'));
      assert.ok(container.textContent?.includes('DISCLAIMER: This automated pre-screening report'));
      assert.equal(container.querySelector('[data-testid="provenance"]')?.textContent, 'live');

      // Clicking Reset Defaults restores baseline form values and baseline assessment
      const resetBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Reset Defaults'),
      )!;
      await act(async () => {
        resetBtn.click();
      });
      await flush();

      assert.equal(floorAreaInput.value, '350');
      assert.equal(unitsInput.value, '3');
      assert.equal(container.querySelector('[data-testid="provenance"]')?.textContent, 'derived');
      assert.ok(container.textContent?.includes('Overall verdict: CLEAR'));
    });
  });

  test('switching active parcel aborts pending pre-screen request, clears custom result, and resets form', async () => {
    await withDom(async ({ win, container, render, flush }) => {
      let capturedSignal: AbortSignal | null = null;
      let resolvePendingFetch: ((res: Response) => void) | null = null;

      const mockFetch = ((_input: RequestInfo | URL, init?: RequestInit) => {
        capturedSignal = init?.signal ?? null;
        return new Promise<Response>((resolve) => {
          resolvePendingFetch = resolve;
        });
      }) as unknown as typeof fetch;

      await render(
        React.createElement(StudioScreeningPanel, {
          activeParcel: PARCEL_101,
          selectedGeography: 'Sea Point',
          baselineAssessment: makeAssessment(PARCEL_101),
          baselineProvenance: BASELINE_PROVENANCE,
          onInspectZoningOnMap: () => {},
          renderProvenanceBar: (p) =>
            React.createElement('div', { 'data-testid': 'provenance' }, p?.availability ?? 'none'),
          fetchFn: mockFetch,
        }),
      );

      const floorAreaInput = container.querySelector('#prescreen-floor-area-input') as HTMLInputElement;
      await act(async () => {
        setNativeInputValue(win, floorAreaInput, '1500');
      });

      const form = container.querySelector('form')!;
      await act(async () => {
        form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      });
      await flush();

      assert.ok(capturedSignal, 'Expected AbortSignal to be passed to fetch');
      assert.equal((capturedSignal as AbortSignal).aborted, false);

      // Switch to Erf 202 while Erf 101 request is still in flight
      await render(
        React.createElement(StudioScreeningPanel, {
          activeParcel: PARCEL_202,
          selectedGeography: 'Claremont',
          baselineAssessment: makeAssessment(PARCEL_202),
          baselineProvenance: BASELINE_PROVENANCE,
          onInspectZoningOnMap: () => {},
          renderProvenanceBar: (p) =>
            React.createElement('div', { 'data-testid': 'provenance' }, p?.availability ?? 'none'),
          fetchFn: mockFetch,
        }),
      );

      assert.equal((capturedSignal as AbortSignal).aborted, true);

      // Even if the stale promise resolves late, it must not overwrite Erf 202
      await act(async () => {
        resolvePendingFetch?.(
          new Response(
            JSON.stringify({
              success: true,
              assessment: makeAssessment(PARCEL_101, {
                overallStatus: 'constraint_identified',
                summaryNarrative: 'STALE ERF 101 RESULT',
              }),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      });
      await flush();

      const updatedFloorAreaInput = container.querySelector('#prescreen-floor-area-input') as HTMLInputElement;
      assert.equal(updatedFloorAreaInput.value, '350');
      assert.ok(!container.textContent?.includes('STALE ERF 101 RESULT'));
      assert.ok(container.textContent?.includes('Erf 202'));
    });
  });

  test('renders inline error alert without submitting when inputs violate numeric bounds', async () => {
    await withDom(async ({ win, container, render, flush }) => {
      let fetchCalled = false;
      const mockFetch = (async () => {
        fetchCalled = true;
        return new Response('{}', { status: 200 });
      }) as unknown as typeof fetch;

      await render(
        React.createElement(StudioScreeningPanel, {
          activeParcel: PARCEL_101,
          selectedGeography: 'Sea Point',
          baselineAssessment: makeAssessment(PARCEL_101),
          baselineProvenance: BASELINE_PROVENANCE,
          onInspectZoningOnMap: () => {},
          renderProvenanceBar: () => null,
          fetchFn: mockFetch,
        }),
      );

      const heightInput = container.querySelector('#prescreen-height-input') as HTMLInputElement;
      await act(async () => {
        setNativeInputValue(win, heightInput, '250');
      });

      const form = container.querySelector('form')!;
      await act(async () => {
        form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
      });
      await flush();

      assert.equal(fetchCalled, false);
      const alert = container.querySelector('[role="alert"]');
      assert.ok(alert?.textContent?.includes('between 1 and 150 m'));
    });
  });
});
