/**
 * ============================================================
 * FILE: src/components/compare/__tests__/AIComparisonSummary.unit.test.tsx
 * PURPOSE:
 *   Unit tests for AIComparisonSummary auto-invalidation on parcel,
 *   hydration status, and scenario weight changes, Regenerate action
 *   visibility, PII scrubbing preservation, and out-of-order response
 *   guarding via monotonic requestIdRef.
 *
 * HARNESS: jsdom + React createRoot + act (node:test).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { AIComparisonSummary } from '../AIComparisonSummary';
import { geminiService } from '@/services/geminiService';
import {
  assembleComparisonDossier,
  normalizeParcelToDossierEntry,
  type ComparisonDossier,
  type ComparisonDossierEntry,
  type ScenarioWeights,
} from '@/services/comparisonDossierService';
import type { CompareItem } from '@/contexts/CompareContext';

function makeItem(id: string, erf: string, valuationZar: number, extentM2: number): CompareItem {
  return {
    id,
    type: 'parcel',
    title: `Erf ${erf}`,
    projectId: null,
    data: {
      erfNumber: erf,
      suburb: 'Gardens',
      zoning: 'SR1',
      extentM2,
      valuationZar,
    },
  };
}

function makeDossier(
  items: CompareItem[],
  weights: ScenarioWeights,
  statusOverrides?: Record<string, ComparisonDossierEntry['hydrationStatus']>
): ComparisonDossier {
  const entriesMap: Record<string, ComparisonDossierEntry> = {};
  for (const item of items) {
    const status = statusOverrides?.[item.id] ?? 'hydrated';
    entriesMap[item.id] = normalizeParcelToDossierEntry(item, null, status, null);
  }
  return assembleComparisonDossier(items, entriesMap, weights);
}

async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    render: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void>
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/compare',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const render = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ container, render });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('AIComparisonSummary invalidation, regenerate, and stale-response guarding', () => {
  it('generates insight with PII scrubbing, shows Regenerate button, and clears insight on weight or parcel changes', async () => {
    const origGenerateText = geminiService.generateText;
    const origScrub = geminiService.scrubParcelData;
    let scrubCalls = 0;

    geminiService.scrubParcelData = ((parcel: Parameters<typeof geminiService.scrubParcelData>[0]) => {
      scrubCalls += 1;
      return origScrub.call(geminiService, parcel);
    }) as typeof geminiService.scrubParcelData;

    geminiService.generateText = (async () => 'Initial underwriting comparison summary.') as typeof geminiService.generateText;

    try {
      await withDom(async ({ container, render }) => {
        const itemsA = [
          makeItem('cct-1', '101', 3_000_000, 600),
          makeItem('cct-2', '202', 4_500_000, 850),
        ];
        const dossier1 = makeDossier(itemsA, { extent: 4, affordability: 3, evidence: 3 });

        await render(React.createElement(AIComparisonSummary, { items: itemsA, dossier: dossier1 }));

        const genBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          (b.textContent ?? '').includes('Generate Insight')
        );
        assert.ok(genBtn, 'must show Generate Insight button initially');

        await act(async () => {
          genBtn!.click();
        });

        assert.strictEqual(scrubCalls, 2, 'must scrub every parcel via geminiService.scrubParcelData');
        assert.ok(
          (container.textContent ?? '').includes('Initial underwriting comparison summary.'),
          'must render generated insight'
        );
        const regenBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          (b.textContent ?? '').includes('Regenerate')
        );
        assert.ok(regenBtn, 'must display Regenerate button once insight is present');

        // Changing scenario weights clears stale insight and restores Generate Insight button
        const dossierWeightChanged = makeDossier(itemsA, { extent: 1, affordability: 5, evidence: 3 });
        await render(
          React.createElement(AIComparisonSummary, { items: itemsA, dossier: dossierWeightChanged })
        );

        assert.strictEqual(
          (container.textContent ?? '').includes('Initial underwriting comparison summary.'),
          false,
          'weight change must clear stale AI summary immediately'
        );
        const restoredBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          (b.textContent ?? '').includes('Generate Insight')
        );
        assert.ok(restoredBtn, 'Generate Insight button must reappear after weight change');

        // Generate again, then swap a parcel and confirm insight clears again
        await act(async () => {
          restoredBtn!.click();
        });
        assert.ok((container.textContent ?? '').includes('Initial underwriting comparison summary.'));

        const itemsSwapped = [
          makeItem('cct-1', '101', 3_000_000, 600),
          makeItem('cct-3', '303', 2_800_000, 500),
        ];
        const dossierSwapped = makeDossier(itemsSwapped, { extent: 1, affordability: 5, evidence: 3 });
        await render(
          React.createElement(AIComparisonSummary, { items: itemsSwapped, dossier: dossierSwapped })
        );

        assert.strictEqual(
          (container.textContent ?? '').includes('Initial underwriting comparison summary.'),
          false,
          'parcel swap must clear stale AI summary immediately'
        );
      });
    } finally {
      geminiService.generateText = origGenerateText;
      geminiService.scrubParcelData = origScrub;
    }
  });

  it('ignores out-of-order responses after inputs change mid-flight or after a newer request completes', async () => {
    const origGenerateText = geminiService.generateText;
    const pendingResolvers: Array<(value: string) => void> = [];

    geminiService.generateText = (() =>
      new Promise<string>((resolve) => {
        pendingResolvers.push(resolve);
      })) as typeof geminiService.generateText;

    try {
      await withDom(async ({ container, render }) => {
        const items = [
          makeItem('cct-1', '101', 3_000_000, 600),
          makeItem('cct-2', '202', 4_500_000, 850),
        ];
        const dossier1 = makeDossier(items, { extent: 4, affordability: 3, evidence: 3 });

        await render(React.createElement(AIComparisonSummary, { items, dossier: dossier1 }));

        // Start request #1 (stays pending)
        const genBtn1 = Array.from(container.querySelectorAll('button')).find((b) =>
          (b.textContent ?? '').includes('Generate Insight')
        );
        await act(async () => {
          genBtn1!.click();
        });
        assert.strictEqual(pendingResolvers.length, 1);

        // Change weights while request #1 is in flight -> resets loading & invalidates request #1
        const dossier2 = makeDossier(items, { extent: 5, affordability: 1, evidence: 2 });
        await render(React.createElement(AIComparisonSummary, { items, dossier: dossier2 }));

        // Start request #2 under the new weights
        const genBtn2 = Array.from(container.querySelectorAll('button')).find((b) =>
          (b.textContent ?? '').includes('Generate Insight')
        );
        assert.ok(genBtn2, 'Generate Insight button must be available after mid-flight input change');
        await act(async () => {
          genBtn2!.click();
        });
        assert.strictEqual(pendingResolvers.length, 2);

        // Resolve request #2 first (newer), then resolve request #1 (stale, out-of-order)
        await act(async () => {
          pendingResolvers[1]('Fresh summary for updated weights.');
          await Promise.resolve();
        });
        assert.ok((container.textContent ?? '').includes('Fresh summary for updated weights.'));

        await act(async () => {
          pendingResolvers[0]('Stale summary from superseded request.');
          await Promise.resolve();
        });
        assert.ok(
          (container.textContent ?? '').includes('Fresh summary for updated weights.'),
          'newer summary must remain displayed'
        );
        assert.strictEqual(
          (container.textContent ?? '').includes('Stale summary from superseded request.'),
          false,
          'out-of-order response from earlier request must not overwrite state'
        );
      });
    } finally {
      geminiService.generateText = origGenerateText;
    }
  });
});
