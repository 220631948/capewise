/**
 * ============================================================
 * FILE: src/components/compare/__tests__/AIComparisonSummary.unit.test.tsx
 * PURPOSE:
 *   Unit tests for AIComparisonSummary deterministic dossier fingerprinting,
 *   stale summary detection, persistent Regenerate control, request cancellation
 *   via AbortController, and out-of-order response suppression.
 *
 * HARNESS: jsdom + React createRoot + act (node:test).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { AIComparisonSummary, buildDossierFingerprint } from '../AIComparisonSummary';
import { geminiService } from '@/services/geminiService';
import {
  assembleComparisonDossier,
  normalizeParcelToDossierEntry,
  type ComparisonDossier,
  type ScenarioWeights,
} from '@/services/comparisonDossierService';
import type { CompareItem } from '@/contexts/CompareContext';

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeItem(id: string, valuationZar: number, extentM2: number): CompareItem {
  return {
    id,
    type: 'parcel',
    title: `Erf ${id.replace(/^cct-/i, '')}`,
    projectId: null,
    data: {
      erfNumber: id.replace(/^cct-/i, ''),
      suburb: 'Gardens',
      zoning: 'SR1',
      extentM2,
      valuationZar,
    },
  };
}

function makeDossier(items: CompareItem[], weights: ScenarioWeights): ComparisonDossier {
  const entriesById = Object.fromEntries(
    items.map((item) => [item.id, normalizeParcelToDossierEntry(item, null, 'hydrated', null)])
  );
  return assembleComparisonDossier(items, entriesById, weights);
}

async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    render: (element: React.ReactElement) => Promise<void>;
    unmount: () => Promise<void>;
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

  const unmount = async () => {
    await act(async () => {
      root.unmount();
    });
  };

  try {
    await fn({ container, render, unmount });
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

describe('AIComparisonSummary staleness detection and request cancellation', () => {
  it('computes a deterministic fingerprint that changes when parcels, hydration status, fields, or weights change', () => {
    const items = [makeItem('cct-101', 3_000_000, 600), makeItem('cct-202', 4_500_000, 900)];
    const baseWeights: ScenarioWeights = { extent: 4, affordability: 3, evidence: 3 };
    const dossierA = makeDossier(items, baseWeights);
    const dossierB = makeDossier(items, baseWeights);

    const fpA = buildDossierFingerprint(dossierA.entries, dossierA.weights);
    const fpB = buildDossierFingerprint(dossierB.entries, dossierB.weights);
    assert.strictEqual(fpA, fpB, 'identical inputs must produce identical fingerprints');

    const weightChanged = buildDossierFingerprint(dossierA.entries, {
      extent: 5,
      affordability: 1,
      evidence: 3,
    });
    assert.notStrictEqual(fpA, weightChanged, 'weight change must change fingerprint');

    const statusChangedEntries = dossierA.entries.map((entry, idx) =>
      idx === 0 ? { ...entry, hydrationStatus: 'error' as const } : entry
    );
    assert.notStrictEqual(
      fpA,
      buildDossierFingerprint(statusChangedEntries, dossierA.weights),
      'hydrationStatus change must change fingerprint'
    );

    const parcelChanged = makeDossier(
      [makeItem('cct-101', 3_000_000, 600), makeItem('cct-303', 4_500_000, 900)],
      baseWeights
    );
    assert.notStrictEqual(
      fpA,
      buildDossierFingerprint(parcelChanged.entries, parcelChanged.weights),
      'parcel ID change must change fingerprint'
    );
  });

  it('shows a stale notice and keeps Regenerate visible after weights or parcels change without auto-fetching', async () => {
    await withDom(async ({ container, render }) => {
      const originalGenerateText = geminiService.generateText;
      const originalScrub = geminiService.scrubParcelData;
      let generateCalls = 0;
      let scrubCalls = 0;

      geminiService.scrubParcelData = ((parcel: Parameters<typeof geminiService.scrubParcelData>[0]) => {
        scrubCalls += 1;
        return originalScrub.call(geminiService, parcel);
      }) as typeof geminiService.scrubParcelData;

      geminiService.generateText = async () => {
        generateCalls += 1;
        return `Underwriting summary #${generateCalls}`;
      };

      try {
        const items = [makeItem('cct-101', 3_000_000, 600), makeItem('cct-202', 4_500_000, 900)];
        const initialDossier = makeDossier(items, { extent: 4, affordability: 3, evidence: 3 });

        await render(
          React.createElement(AIComparisonSummary, { items, dossier: initialDossier })
        );

        const generateBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Generate Insight')
        );
        assert.ok(generateBtn, 'initial button must say Generate Insight');

        await act(async () => {
          generateBtn!.click();
        });

        assert.strictEqual(generateCalls, 1);
        assert.ok(scrubCalls >= 2, 'must scrub parcel data before building prompt');
        assert.ok(container.textContent?.includes('Underwriting summary #1'));

        // Regenerate button stays visible after first insight
        const regenerateBtnBeforeStale = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Regenerate')
        );
        assert.ok(regenerateBtnBeforeStale, 'Regenerate button must remain visible after generating');
        assert.strictEqual(
          container.querySelector('[role="status"]'),
          null,
          'no stale notice while dossier matches generated fingerprint'
        );

        // Update scenario weights -> stale notice must appear without auto-calling Gemini
        const updatedDossier = makeDossier(items, { extent: 5, affordability: 1, evidence: 2 });
        await render(
          React.createElement(AIComparisonSummary, { items, dossier: updatedDossier })
        );

        assert.strictEqual(
          generateCalls,
          1,
          'changing weights must NOT automatically trigger Gemini API calls'
        );
        const staleBanner = container.querySelector('[role="status"]');
        assert.ok(staleBanner, 'must render stale notice when weights change');
        assert.ok(
          /out of date/i.test(staleBanner!.textContent ?? ''),
          'stale notice must explain the summary is out of date'
        );
        assert.ok(
          container.textContent?.includes('Underwriting summary #1'),
          'existing summary must remain readable while stale'
        );

        // Clicking Regenerate refreshes the summary and clears the stale notice
        const regenerateBtn = Array.from(container.querySelectorAll('button')).find((b) =>
          b.textContent?.includes('Regenerate')
        );
        assert.ok(regenerateBtn);
        await act(async () => {
          regenerateBtn!.click();
        });

        assert.strictEqual(generateCalls, 2);
        assert.ok(container.textContent?.includes('Underwriting summary #2'));
        assert.strictEqual(
          container.querySelector('[role="status"]'),
          null,
          'stale notice must clear after regenerating with current dossier'
        );
      } finally {
        geminiService.generateText = originalGenerateText;
        geminiService.scrubParcelData = originalScrub;
      }
    });
  });

  it('aborts the prior in-flight request on regenerate and ignores out-of-order responses', async () => {
    await withDom(async ({ container, render, unmount }) => {
      const originalGenerateText = geminiService.generateText;
      const requests: Array<{
        deferred: ReturnType<typeof createDeferred<string | null>>;
        signal?: AbortSignal;
      }> = [];

      geminiService.generateText = async (_prompt, _sys, signal) => {
        const deferred = createDeferred<string | null>();
        requests.push({ deferred, signal });
        return deferred.promise;
      };

      try {
        const items = [makeItem('cct-101', 3_000_000, 600), makeItem('cct-202', 4_500_000, 900)];
        const dossier = makeDossier(items, { extent: 4, affordability: 3, evidence: 3 });

        await render(React.createElement(AIComparisonSummary, { items, dossier }));

        // Trigger first request
        const firstBtn = container.querySelector('button')!;
        await act(async () => {
          firstBtn.click();
        });
        assert.strictEqual(requests.length, 1);
        assert.strictEqual(requests[0].signal?.aborted, false);

        // Trigger second request while first is still pending
        const secondBtn = container.querySelector('button')!;
        await act(async () => {
          secondBtn.click();
        });
        assert.strictEqual(requests.length, 2);
        assert.strictEqual(
          requests[0].signal?.aborted,
          true,
          'second request must abort the first in-flight AbortSignal'
        );
        assert.strictEqual(requests[1].signal?.aborted, false);

        // Resolve second request first, then resolve stale first request late
        await act(async () => {
          requests[1].deferred.resolve('Latest fresh summary');
          await Promise.resolve();
        });
        await act(async () => {
          requests[0].deferred.resolve('Stale superseded summary');
          await Promise.resolve();
        });

        assert.ok(container.textContent?.includes('Latest fresh summary'));
        assert.ok(!container.textContent?.includes('Stale superseded summary'));

        // Trigger a third request and unmount -> must abort signal
        await act(async () => {
          container.querySelector('button')!.click();
        });
        assert.strictEqual(requests.length, 3);
        assert.strictEqual(requests[2].signal?.aborted, false);

        await unmount();
        assert.strictEqual(
          requests[2].signal?.aborted,
          true,
          'unmounting must abort any in-flight AI request'
        );
      } finally {
        geminiService.generateText = originalGenerateText;
      }
    });
  });

  it('passes structured ragContext across compared parcels and renders verified citation badges', async () => {
    await withDom(async ({ container, render }) => {
      const originalGenerateText = geminiService.generateText;
      let capturedRagContext: Record<string, unknown> | undefined;

      geminiService.generateText = (async (_prompt, _sys, _signal, options) => {
        capturedRagContext = options?.ragContext as Record<string, unknown> | undefined;
        options?.onGroundingCitations?.([
          {
            type: 'bylaw',
            id: 'DMS-2015-SR1',
            source: 'DMS 2015 Item 21',
            title: 'Single Residential 1 Development Rules',
          },
        ]);
        return 'Comparison grounded in DMS 2015 Item 21.';
      }) as typeof geminiService.generateText;

      try {
        const items = [makeItem('cct-101', 3_000_000, 600), makeItem('cct-202', 4_500_000, 900)];
        const dossier = makeDossier(items, { extent: 4, affordability: 3, evidence: 3 });

        await render(React.createElement(AIComparisonSummary, { items, dossier }));

        await act(async () => {
          container.querySelector('button')!.click();
        });

        assert.equal(capturedRagContext?.enabled, true);
        assert.deepEqual(capturedRagContext?.zoningCodes, ['SR1']);
        assert.ok(container.textContent?.includes('DMS 2015 Item 21'));
        assert.ok(container.querySelector('[data-testid="grounding-citations-list"]'));
      } finally {
        geminiService.generateText = originalGenerateText;
      }
    });
  });
});
