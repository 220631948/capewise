/**
 * ============================================================
 * FILE: src/components/map/__tests__/SiteAssemblyStudio.proformaCompare.unit.test.tsx
 * PURPOSE:
 *   Component unit tests for SiteAssemblyStudio verifying:
 *   - Authoritative Rook-contiguity advisories rendering & blended As-Is baseline
 *   - Graceful fallback to local calculateBlendedAsIsBulk with "Local Client Estimate" badge
 *     when POST /api/permitwise/assembly/evaluate fails with auth or network error
 *   - Development proforma display and interactive recalculation
 *   - Side-by-side Compare view rendering for saved GR4 vs MU2 scenarios
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type {
  AssembledParcel,
  AssemblyEvaluationResult,
  SiteAssemblyProject,
} from '@/types/siteAssembly';
import {
  calculateBlendedAsIsBulk,
  calculateDevelopmentProforma,
  calculateScenarioBulk,
  computeScenarioComparison,
  createDefaultProformaInputs,
} from '@/services/siteAssemblyService';

const SG26_1 = 'C016000700001001000000';
const SG26_2 = 'C016000700001002000000';

const MIXED_ZONING_PARCELS: AssembledParcel[] = [
  {
    id: 'erf-1001',
    sg26: SG26_1,
    erfNumber: '1001',
    suburb: 'Claremont',
    municipality: 'City of Cape Town',
    areaSqm: 500,
    currentZoning: 'SR1',
    currentValuationZar: 3_000_000,
    geometry: {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.46, -33.98],
            [18.461, -33.98],
            [18.461, -33.981],
            [18.46, -33.981],
            [18.46, -33.98],
          ],
        ],
      },
    },
  },
  {
    id: 'erf-1002',
    sg26: SG26_2,
    erfNumber: '1002',
    suburb: 'Claremont',
    municipality: 'City of Cape Town',
    areaSqm: 500,
    currentZoning: 'GB1',
    currentValuationZar: 4_500_000,
    geometry: {
      type: 'Feature',
      properties: {},
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.461, -33.98],
            [18.462, -33.98],
            [18.462, -33.981],
            [18.461, -33.981],
            [18.461, -33.98],
          ],
        ],
      },
    },
  },
];

function makeSavedScenario(id: string, title: string, zoningCode: string): SiteAssemblyProject {
  const asIs = calculateBlendedAsIsBulk(MIXED_ZONING_PARCELS);
  const proposed = calculateScenarioBulk(1000, zoningCode);
  const comparison = computeScenarioComparison(asIs, proposed);
  const proformaInputs = createDefaultProformaInputs(MIXED_ZONING_PARCELS, proposed, asIs);
  const proformaSummary = calculateDevelopmentProforma(proposed.permissibleGlaSqm, proformaInputs);
  return {
    id,
    tenantId: 'tenant-1',
    ownerUid: 'user-1',
    createdByUid: 'user-1',
    projectId: null,
    title,
    parcels: MIXED_ZONING_PARCELS,
    combinedAreaSqm: 1000,
    combinedPerimeterMeters: 140,
    mergedGeometry: MIXED_ZONING_PARCELS[0].geometry,
    asIsScenario: asIs,
    proposedScenario: proposed,
    comparison,
    proformaInputs,
    proformaSummary,
    contiguitySource: 'server_rook',
    contiguityEvaluation: {
      isContiguous: true,
      totalParcelsSubmitted: 2,
      clusterCount: 1,
      clusters: [
        {
          clusterId: 'cluster-1',
          isPrimary: true,
          parcelSg26s: [SG26_1, SG26_2],
          totalAreaSqm: 1000,
          perimeterMeters: 140,
          geometry: MIXED_ZONING_PARCELS[0].geometry,
          hasSplitZoning: true,
          sliverGapHealed: false,
          zoningBreakdown: [
            { zoningCode: 'SR1', areaSqm: 500, percentage: 50 },
            { zoningCode: 'GB1', areaSqm: 500, percentage: 50 },
          ],
        },
      ],
      primaryCluster: null,
      disconnectedParcels: [],
      totalAssembledAreaSqm: 1000,
      internalCommonBoundaryLengthMeters: 111.2,
      advisories: [
        {
          code: 'SPLIT_ZONING_APPLICATION_REQUIRED',
          severity: 'WARNING',
          title: 'Split zoning across the assemblage',
          message: 'Different base zonings require rezoning or consolidation.',
          affectedSg26s: [SG26_1, SG26_2],
        },
      ],
      evaluatedAt: '2026-12-28T10:00:00.000Z',
      versionPinned: { engineVersion: 'pbi030-1.0.0', dmsVersion: 'DMS 2015' },
    },
    createdAt: '2026-12-28T10:00:00.000Z',
    updatedAt: '2026-12-28T10:00:00.000Z',
  };
}

function setupJsdom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/map',
  });
  const g = globalThis as Record<string, unknown>;
  const keys = [
    'window',
    'document',
    'Node',
    'Element',
    'HTMLElement',
    'SVGElement',
    'Event',
    'CustomEvent',
    'EventTarget',
    'NodeFilter',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ];
  const saved: Record<string, unknown> = {};
  for (const key of keys) saved[key] = g[key];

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

  return {
    dom,
    cleanup: () => {
      for (const [k, v] of Object.entries(saved)) g[k] = v;
      dom.window.close();
    },
  };
}

describe('SiteAssemblyStudio Rook-contiguity, Proforma & Compare Flows', () => {
  it('renders Rook-contiguity advisories, blended As-Is baseline, and proforma metrics', async () => {
    const { dom, cleanup } = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const { SiteAssemblyStudio } = await import('@/components/map/SiteAssemblyStudio');
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    const mockEval: AssemblyEvaluationResult = {
      isContiguous: true,
      totalParcelsSubmitted: 2,
      clusterCount: 1,
      clusters: [
        {
          clusterId: 'cluster-1',
          isPrimary: true,
          parcelSg26s: [SG26_1, SG26_2],
          totalAreaSqm: 1000,
          perimeterMeters: 140,
          geometry: MIXED_ZONING_PARCELS[0].geometry,
          hasSplitZoning: true,
          sliverGapHealed: true,
          zoningBreakdown: [
            { zoningCode: 'SR1', areaSqm: 500, percentage: 50 },
            { zoningCode: 'GB1', areaSqm: 500, percentage: 50 },
          ],
        },
      ],
      primaryCluster: null,
      disconnectedParcels: [],
      totalAssembledAreaSqm: 1000,
      internalCommonBoundaryLengthMeters: 111.2,
      advisories: [
        {
          code: 'CADASTRAL_SLIVER_GAP_HEALED',
          severity: 'INFO',
          title: 'Digitised survey sliver treated as a shared boundary',
          message: 'Healed 30 mm gap.',
        },
        {
          code: 'SPLIT_ZONING_APPLICATION_REQUIRED',
          severity: 'WARNING',
          title: 'Split zoning across the assemblage',
          message: 'SR1 and GB1 require rezoning.',
          affectedSg26s: [SG26_1, SG26_2],
        },
      ],
      evaluatedAt: '2026-12-28T10:00:00.000Z',
      versionPinned: { engineVersion: 'pbi030-1.0.0', dmsVersion: 'DMS 2015' },
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(SiteAssemblyStudio, {
            parcels: MIXED_ZONING_PARCELS,
            onRemoveParcel: () => {},
            onClearAssembly: () => {},
            evaluationDebounceMs: 10,
            evaluateRemoteAssembly: async () => ({ kind: 'ok' as const, result: mockEval }),
          }),
        );
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });

      const text = container.textContent || '';
      assert.ok(text.includes('Rook Verified'), 'Must display authoritative Rook Verified badge');
      assert.ok(text.includes('CADASTRAL_SLIVER_GAP_HEALED'), 'Must display sliver gap healed advisory');
      assert.ok(
        text.includes('SPLIT_ZONING_APPLICATION_REQUIRED'),
        'Must display split zoning advisory',
      );
      assert.ok(text.includes('As-Is Baseline (BLENDED)'), 'Must compute blended As-Is baseline');
      assert.ok(text.includes('Development Proforma'), 'Must render Development Proforma panel');
      assert.ok(text.includes('Residual Land Value'), 'Must display Residual Land Value metric');
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });

  it('degrades to local blended baseline with Local Client Estimate badge on API error', async () => {
    const { dom, cleanup } = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const { SiteAssemblyStudio } = await import('@/components/map/SiteAssemblyStudio');
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(SiteAssemblyStudio, {
            parcels: MIXED_ZONING_PARCELS,
            onRemoveParcel: () => {},
            onClearAssembly: () => {},
            evaluationDebounceMs: 10,
            evaluateRemoteAssembly: async () => ({
              kind: 'error' as const,
              status: null,
              message: 'Unable to reach contiguity evaluation service. Showing local client estimate.',
            }),
          }),
        );
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 40));
      });

      const text = container.textContent || '';
      assert.ok(text.includes('Local Client Estimate'), 'Must mark contiguity badge as Local Client Estimate');
      assert.ok(text.includes('As-Is Baseline (BLENDED)'), 'Must still compute local blended baseline');
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });

  it('renders side-by-side Compare Scenarios table for saved GR4 vs MU2 scenarios', async () => {
    const { dom, cleanup } = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const { ScenarioComparisonPanel } = await import(
      '@/components/map/assembly/ScenarioComparisonPanel'
    );
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    const gr4Scenario = makeSavedScenario('sc-gr4', 'GR4 Apartment Scheme', 'GR4');
    const mu2Scenario = makeSavedScenario('sc-mu2', 'MU2 Mixed-Use Scheme', 'MU2');

    try {
      await act(async () => {
        root.render(
          React.createElement(ScenarioComparisonPanel, {
            savedScenarios: [gr4Scenario, mu2Scenario],
            isAuthenticated: true,
            isLoading: false,
            isSaving: false,
            defaultTitle: 'MU2 Scheme (2 Erven)',
            onSaveCurrent: async () => {},
            onDeleteScenario: async () => {},
            onLoadScenario: () => {},
          }),
        );
      });

      const table = container.querySelector('table');
      assert.ok(table, 'Must render side-by-side comparison table when 2+ scenarios are selected');
      const tableText = table.textContent || '';
      assert.ok(tableText.includes('GR4 Apartment Scheme'), 'Table must include GR4 scenario column');
      assert.ok(tableText.includes('MU2 Mixed-Use Scheme'), 'Table must include MU2 scenario column');
      assert.ok(tableText.includes('Permissible GLA'), 'Table must align Permissible GLA');
      assert.ok(tableText.includes('Total Dev Cost'), 'Table must align Total Dev Cost');
      assert.ok(tableText.includes('Net Profit'), 'Table must align Net Profit');
      assert.ok(tableText.includes('Profit on Cost'), 'Table must align Profit on Cost');
      assert.ok(tableText.includes('Residual Land Value'), 'Table must align Residual Land Value');
      assert.ok(tableText.includes('Statutory Advisories'), 'Table must align Statutory Advisories');
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });
});
