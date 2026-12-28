/**
 * ============================================================
 * FILE: src/components/map/__tests__/SiteAssemblyStudio.permitwise.unit.test.tsx
 * PURPOSE:
 *   Unit & integration tests for SiteAssemblyStudio wired to the PermitWise
 *   assembly evaluation and consolidation yield APIs:
 *   - Contiguous 1,000 m²+ assemblage (DMS Item 21/22 lift, 4-zone rezoning
 *     ladder with Apply to 3D envelope, MPBL Item 139 DC advisory, and
 *     customBuiltFloorSpaceSqm headroom provenance override)
 *   - Split-zoned pair (SR1 + GR2) showing area-weighted sub-envelopes and
 *     SPLIT_ZONING_APPLICATION_REQUIRED advisory instead of parcels[0] inflation
 *   - Non-contiguous / corner-touching pair rendering NON_CONTIGUOUS_ASSEMBLY
 *     and DIAGONAL_CORNER_TOUCH_REJECTED advisories and propagating clusters
 *   - Guest / unauthorized fallback to calculateBlendedAsIsBulk with sign-in prompt
 *   - Extended GeoJSON, CSV, and PDF exports with verified clusters & MPBL Item 139
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { AssembledParcel, AssemblyEvaluationResult, BulkScenario } from '@/types/siteAssembly';
import { evaluateAssembly } from '@/services/permitwise/CadastralAssemblyService';
import { ConsolidationYieldService } from '@/services/permitwise/ConsolidationYieldService';
import { toCadastralParcelInputs, type AssemblyClientDeps } from '@/services/permitwise/assemblyClient';
import { buildAssemblyCsv, buildAssemblyPdf } from '@/services/proformaExportService';
import { calculateBlendedAsIsBulk, calculateScenarioBulk, computeScenarioComparison } from '@/services/siteAssemblyService';

function makeParcel(
  id: string,
  sg26: string,
  erfNumber: string,
  zoning: string,
  areaSqm: number,
  coords: [number, number][],
): AssembledParcel {
  return {
    id,
    sg26,
    erfNumber,
    suburb: 'Claremont',
    municipality: 'City of Cape Town',
    areaSqm,
    currentZoning: zoning,
    currentValuationZar: 6_000_000,
    geometry: {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [coords],
      },
    },
  };
}

// Two contiguous 600 m² SR1 erven (total 1,200 m² >= 1,000 m² threshold)
const CONTIGUOUS_SR1_PAIR: AssembledParcel[] = [
  makeParcel('erf-101', 'C01600070000010100000', '101', 'SR1', 600, [
    [18.4650, -33.9800],
    [18.4653, -33.9800],
    [18.4653, -33.9802],
    [18.4650, -33.9802],
    [18.4650, -33.9800],
  ]),
  makeParcel('erf-102', 'C01600070000010200000', '102', 'SR1', 600, [
    [18.4653, -33.9800],
    [18.4656, -33.9800],
    [18.4656, -33.9802],
    [18.4653, -33.9802],
    [18.4653, -33.9800],
  ]),
];

// Split-zoned contiguous pair: SR1 + GR2
const SPLIT_ZONED_PAIR: AssembledParcel[] = [
  CONTIGUOUS_SR1_PAIR[0],
  makeParcel('erf-103', 'C01600070000010300000', '103', 'GR2', 600, [
    [18.4653, -33.9800],
    [18.4656, -33.9800],
    [18.4656, -33.9802],
    [18.4653, -33.9802],
    [18.4653, -33.9800],
  ]),
];

// Diagonal corner-touching pair (meets only at [18.4653, -33.9802])
const CORNER_TOUCH_PAIR: AssembledParcel[] = [
  CONTIGUOUS_SR1_PAIR[0],
  makeParcel('erf-104', 'C01600070000010400000', '104', 'SR1', 600, [
    [18.4653, -33.9802],
    [18.4656, -33.9802],
    [18.4656, -33.9804],
    [18.4653, -33.9804],
    [18.4653, -33.9802],
  ]),
];

function createServerBackedDeps(): {
  deps: AssemblyClientDeps;
  calls: Array<{ url: string; body: Record<string, unknown> }>;
} {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
  const deps: AssemblyClientDeps = {
    getToken: async () => 'test-bearer-token',
    isOnline: () => true,
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      calls.push({ url, body });

      if (url.endsWith('/api/permitwise/assembly/evaluate')) {
        const result = evaluateAssembly(body as unknown as Parameters<typeof evaluateAssembly>[0]);
        return {
          status: 200,
          json: async () => ({ success: true, data: result }),
        } as unknown as Response;
      }

      if (url.endsWith('/api/permitwise/assembly/consolidation-yield')) {
        const result = ConsolidationYieldService.evaluateYield(
          body as unknown as Parameters<typeof ConsolidationYieldService.evaluateYield>[0],
        );
        return {
          status: 200,
          json: async () => ({ success: true, data: result }),
        } as unknown as Response;
      }

      return { status: 404, json: async () => ({ error: 'Not found' }) } as unknown as Response;
    }) as unknown as typeof fetch,
  };
  return { deps, calls };
}

async function withDom(
  fn: (ctx: {
    container: HTMLElement;
    dom: JSDOM;
    render: (el: React.ReactElement) => Promise<void>;
    flush: () => Promise<void>;
    downloads: Array<{ filename: string; text: string; type: string; size: number }>;
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const g = globalThis as Record<string, unknown>;
  const savedGlobals: Record<string, unknown> = {
    window: g.window,
    document: g.document,
    Node: g.Node,
    Element: g.Element,
    HTMLElement: g.HTMLElement,
    SVGElement: g.SVGElement,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    EventTarget: g.EventTarget,
    NodeFilter: g.NodeFilter,
    MutationObserver: g.MutationObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.Node = dom.window.Node;
  g.Element = dom.window.Element;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.EventTarget = dom.window.EventTarget;
  g.NodeFilter = dom.window.NodeFilter;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const downloads: Array<{ filename: string; text: string; type: string; size: number }> = [];
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;
  let lastBlob: Blob | null = null;
  URL.createObjectURL = (obj: Blob | MediaSource) => {
    if (obj instanceof Blob) lastBlob = obj;
    return 'blob:capewise-permitwise-test';
  };
  URL.revokeObjectURL = () => {};

  const origClick = dom.window.HTMLAnchorElement.prototype.click;
  dom.window.HTMLAnchorElement.prototype.click = function clickSpy(this: HTMLAnchorElement) {
    const filename = this.getAttribute('download') || '';
    const blobRef = lastBlob;
    if (blobRef) {
      const entry = { filename, text: '', type: blobRef.type, size: blobRef.size };
      downloads.push(entry);
      void blobRef.text().then((t) => {
        entry.text = t;
      });
    }
  };

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  const flush = async () => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40));
    });
  };

  const render = async (el: React.ReactElement) => {
    await act(async () => {
      root.render(el);
    });
    await flush();
  };

  try {
    await fn({ container, dom, render, flush, downloads });
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.window.HTMLAnchorElement.prototype.click = origClick;
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
    for (const [key, val] of Object.entries(savedGlobals)) {
      g[key] = val;
    }
    dom.window.close();
  }
}

describe('SiteAssemblyStudio PermitWise API integration', () => {
  it('renders contiguous DMS Item 21/22 lift, 4-zone rezoning ladder, MPBL Item 139 DC advisory, headroom override, and GeoJSON export', async () => {
    await withDom(async ({ container, render, flush, downloads }) => {
      const { SiteAssemblyStudio } = await import('@/components/map/SiteAssemblyStudio');
      const { deps, calls } = createServerBackedDeps();
      const receivedEvals: Array<AssemblyEvaluationResult | null> = [];
      const envelopeCalls: Array<{ active: boolean; scenario: BulkScenario }> = [];

      await render(
        React.createElement(SiteAssemblyStudio, {
          parcels: CONTIGUOUS_SR1_PAIR,
          onRemoveParcel: () => {},
          onClearAssembly: () => {},
          onEvaluationChange: (ev) => receivedEvals.push(ev),
          onToggle3dEnvelope: (active, scenario) => envelopeCalls.push({ active, scenario }),
          assemblyClientDeps: deps,
        }),
      );

      // 1. Both PermitWise endpoints called sequentially, forwarding assemblyEvaluation
      assert.strictEqual(calls.length, 2);
      assert.ok(calls[0].url.endsWith('/api/permitwise/assembly/evaluate'));
      assert.ok(calls[1].url.endsWith('/api/permitwise/assembly/consolidation-yield'));
      assert.ok(calls[1].body.assemblyEvaluation, 'must forward assemblyEvaluation');

      // 2. onEvaluationChange receives verified evaluation
      const latestEval = receivedEvals.at(-1);
      assert.ok(latestEval && latestEval.isContiguous === true);

      // 3. Contiguity status & DMS Item 21/22 yield rendered
      const text = container.textContent || '';
      assert.ok(text.includes('Contiguous Cluster'), 'must display contiguous status');
      assert.ok(text.includes('PROVENANCE_ASSUMED_VACANT'), 'default provenance must be assumed vacant');

      // 4. All 4 rezoning ladder options rendered with thresholdMet: true
      for (const zone of ['GR2', 'GR4', 'MU1', 'GB1']) {
        const optEl = container.querySelector(`[data-rezoning-option="${zone}"]`);
        assert.ok(optEl, `rezoning ladder option ${zone} must be rendered`);
      }
      assert.ok(text.includes('Threshold Met'), '1,200 m² assemblage must meet 1,000 m² threshold');

      // Clicking "Apply GR4" triggers 3D envelope preview with GR4
      const applyGr4Btn = Array.from(container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Apply GR4'),
      );
      assert.ok(applyGr4Btn, 'Apply GR4 button must exist');
      await act(async () => {
        applyGr4Btn.click();
      });
      await flush();
      assert.ok(
        envelopeCalls.some((c) => c.active && c.scenario.zoningCode === 'GR4'),
        'clicking Apply GR4 must activate 3D envelope with GR4 scenario',
      );

      // 5. MPBL Item 139 Development Charges advisory card with verbatim disclaimer
      const dcCard = container.querySelector('[data-testid="mpbl-item-139-dc-card"]');
      assert.ok(dcCard, 'MPBL Item 139 DC card must render when applicable');
      assert.ok(
        (dcCard.textContent || '').includes('City of Cape Town Municipal Planning By-Law Item 139'),
      );
      assert.ok(
        (dcCard.textContent || '').includes('is not a CapeWise tariff estimate.'),
        'verbatim statutory disclaimer must be rendered',
      );

      // 6. customBuiltFloorSpaceSqm override updates provenance to PROVENANCE_USER_OVERRIDE
      const input = container.querySelector('#assembly-built-gfa-override') as HTMLInputElement | null;
      assert.ok(input, 'built floor space override input must render');
      const applyOverrideBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => (b.textContent || '').trim() === 'Apply',
      );
      assert.ok(applyOverrideBtn, 'Apply override button must exist');

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLInputElement.prototype,
          'value',
        )?.set;
        setter?.call(input, '450');
        input.dispatchEvent(new window.Event('input', { bubbles: true }));
      });
      await act(async () => {
        applyOverrideBtn.click();
      });
      await flush();

      assert.strictEqual(calls.length, 3, 'override must only re-call /consolidation-yield');
      assert.ok(calls[2].url.endsWith('/api/permitwise/assembly/consolidation-yield'));
      assert.deepStrictEqual(calls[2].body.options, { customBuiltFloorSpaceSqm: 450 });
      assert.ok(
        (container.textContent || '').includes('PROVENANCE_USER_OVERRIDE'),
        'provenance badge must update to PROVENANCE_USER_OVERRIDE',
      );

      // 7. Extended GeoJSON export includes dissolved cluster polygons, advisories, lift, ladder, and DC disclaimer
      const geoBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        (b.textContent || '').includes('Export GeoJSON'),
      );
      assert.ok(geoBtn);
      await act(async () => {
        geoBtn.click();
      });
      await flush();

      const geoDownload = downloads.find((d) => d.filename.endsWith('.geojson'));
      assert.ok(geoDownload, 'GeoJSON download must trigger');
      const parsed = JSON.parse(geoDownload.text) as Record<string, any>;
      assert.strictEqual(parsed.metadata.crs, 'EPSG:4326');
      assert.strictEqual(parsed.metadata.isContiguous, true);
      assert.strictEqual(parsed.metadata.rezoningLadder.length, 4);
      assert.ok(parsed.metadata.developmentCharges?.disclaimer?.includes('MPBL Item 139'));
      assert.ok(
        parsed.features.some((f: any) => f.properties?.featureRole === 'dissolved_primary_cluster'),
        'GeoJSON must include dissolved primary cluster polygon',
      );
    });
  });

  it('shows area-weighted sub-envelopes and SPLIT_ZONING_APPLICATION_REQUIRED for split-zoned pairs', async () => {
    await withDom(async ({ container, render }) => {
      const { SiteAssemblyStudio } = await import('@/components/map/SiteAssemblyStudio');
      const { deps } = createServerBackedDeps();

      await render(
        React.createElement(SiteAssemblyStudio, {
          parcels: SPLIT_ZONED_PAIR,
          onRemoveParcel: () => {},
          onClearAssembly: () => {},
          assemblyClientDeps: deps,
        }),
      );

      const text = container.textContent || '';
      const splitNotice = container.querySelector(
        '[data-advisory-code="SPLIT_ZONING_APPLICATION_REQUIRED"]',
      );
      assert.ok(splitNotice, 'must render SPLIT_ZONING_APPLICATION_REQUIRED advisory');
      assert.ok(text.includes('Area-Weighted Split-Zoning Sub-Envelopes'));
      assert.ok(text.includes('vs SPLIT'), 'comparison baseline must reflect SPLIT rather than parcels[0] SR1');
    });
  });

  it('renders NON_CONTIGUOUS_ASSEMBLY and DIAGONAL_CORNER_TOUCH_REJECTED for corner-touching pairs', async () => {
    await withDom(async ({ container, render }) => {
      const { SiteAssemblyStudio } = await import('@/components/map/SiteAssemblyStudio');
      const { deps } = createServerBackedDeps();
      let capturedEval: AssemblyEvaluationResult | null = null;

      await render(
        React.createElement(SiteAssemblyStudio, {
          parcels: CORNER_TOUCH_PAIR,
          onRemoveParcel: () => {},
          onClearAssembly: () => {},
          onEvaluationChange: (ev) => {
            capturedEval = ev;
          },
          assemblyClientDeps: deps,
        }),
      );

      assert.ok(capturedEval !== null);
      assert.strictEqual((capturedEval as AssemblyEvaluationResult).isContiguous, false);
      assert.ok(
        container.querySelector('[data-advisory-code="NON_CONTIGUOUS_ASSEMBLY"]'),
        'must render NON_CONTIGUOUS_ASSEMBLY advisory',
      );
      assert.ok(
        container.querySelector('[data-advisory-code="DIAGONAL_CORNER_TOUCH_REJECTED"]'),
        'must render DIAGONAL_CORNER_TOUCH_REJECTED advisory',
      );
    });
  });

  it('falls back to calculateBlendedAsIsBulk with unverified preview banner and sign-in prompt for guests', async () => {
    await withDom(async ({ container, render }) => {
      const { SiteAssemblyStudio } = await import('@/components/map/SiteAssemblyStudio');
      const guestDeps: AssemblyClientDeps = {
        getToken: async () => null,
        isOnline: () => true,
        fetchImpl: (async () => {
          throw new Error('fetch should not be called without auth token');
        }) as unknown as typeof fetch,
      };

      await render(
        React.createElement(SiteAssemblyStudio, {
          parcels: SPLIT_ZONED_PAIR,
          onRemoveParcel: () => {},
          onClearAssembly: () => {},
          assemblyClientDeps: guestDeps,
        }),
      );

      const guestBanner = container.querySelector('[data-testid="assembly-guest-preview-banner"]');
      assert.ok(guestBanner, 'unauthenticated preview banner must render');
      assert.ok((guestBanner.textContent || '').includes('Unverified Blended Preview'));
      const signInLink = guestBanner.querySelector('a[href="/login"]');
      assert.ok(signInLink, 'sign-in prompt link must render');
      assert.ok(
        (container.textContent || '').includes('vs BLENDED'),
        'guest fallback must use calculateBlendedAsIsBulk (BLENDED) instead of single-zone parcels[0]',
      );
    });
  });

  it('includes contiguity clusters, DMS lift, rezoning ladder, and MPBL Item 139 disclaimer in PDF and CSV exports', async () => {
    const conversion = toCadastralParcelInputs(CONTIGUOUS_SR1_PAIR);
    assert.strictEqual(conversion.ok, true);
    if (!conversion.ok) return;

    const evaluation = evaluateAssembly({ parcels: conversion.inputs });
    const yieldResult = ConsolidationYieldService.evaluateYield({
      assemblyEvaluation: evaluation,
      parcels: conversion.inputs,
    });
    const asIs = calculateBlendedAsIsBulk(CONTIGUOUS_SR1_PAIR);
    const proposed = calculateScenarioBulk(1200, 'GR4');
    const comparison = computeScenarioComparison(asIs, proposed);

    const csv = buildAssemblyCsv({
      parcels: CONTIGUOUS_SR1_PAIR,
      combinedAreaSqm: 1200,
      combinedPerimeterMeters: 160,
      asIsScenario: asIs,
      proposedScenario: proposed,
      comparison,
      assemblyEvaluation: evaluation,
      consolidationYield: yieldResult,
    });
    assert.ok(csv.includes('Rook Contiguity Status'));
    assert.ok(csv.includes('DMS Item 21 Permissible GFA'));
    assert.ok(csv.includes('GR4'));
    assert.ok(csv.includes('MPBL Item 139'));

    const pdfBytes = await buildAssemblyPdf({
      parcels: CONTIGUOUS_SR1_PAIR,
      combinedAreaSqm: 1200,
      combinedPerimeterMeters: 160,
      asIsScenario: asIs,
      proposedScenario: proposed,
      comparison,
      assemblyEvaluation: evaluation,
      consolidationYield: yieldResult,
    });
    assert.ok(pdfBytes instanceof Uint8Array && pdfBytes.byteLength > 1500);
  });
});
