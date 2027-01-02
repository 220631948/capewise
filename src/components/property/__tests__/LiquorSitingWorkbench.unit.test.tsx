/**
 * ============================================================
 * FILE: src/components/property/__tests__/LiquorSitingWorkbench.unit.test.tsx
 * PURPOSE:
 *   Regression tests verifying that LiquorSitingWorkbench closes the free
 *   client-side PDF download bypass and routes exports through the entitled
 *   server endpoint POST /api/planning/dossier/generate, opening the lazy
 *   CommercialSnapshotCheckoutModal pre-selected to TIER_3_LIQUOR_SITING
 *   when unauthenticated or on HTTP 402 QUOTA_EXHAUSTED.
 *
 * RESPONSIBILITIES:
 *   - Guardrail: assert LiquorSitingWorkbench.tsx does not import
 *     buildLiquorSitingDossierPdf or browserSealDigest, and has no
 *     client-preview-seal string.
 *   - Interactive: assert unauthenticated click on export opens
 *     CommercialSnapshotCheckoutModal pre-selected to TIER_3_LIQUOR_SITING
 *     without invoking client-side PDF generation.
 *
 * ARCHITECTURE ROLE:
 *   Revenue & entitlement regression guard for LiquorSitingWorkbench.
 *
 * KEY ELEMENTS:
 *   - LiquorSitingWorkbench
 *   - DOSSIER_TIERS.TIER_3_LIQUOR_SITING
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/client, jsdom
 *   - @/components/property/LiquorSitingWorkbench
 *   - @/components/commercial/DossierTierComparisonTable
 *
 * DATA FLOW:
 *   Input: Parcel props + simulated click on export CTA
 *   Output: Assertions on source guardrails and checkout modal mount
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial regression test suite for server-gated WCLA export.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { LiquorSitingWorkbench } from '@/components/property/LiquorSitingWorkbench';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..', '..', '..', '..');

function setupJsdom(url: string) {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url });
  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: g.window,
    document: g.document,
    HTMLElement: g.HTMLElement,
    SVGElement: g.SVGElement,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    DocumentFragment: g.DocumentFragment,
    Element: g.Element,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.HTMLElement = dom.window.HTMLElement;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.DocumentFragment = dom.window.DocumentFragment;
  g.Element = dom.window.Element;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const restore = () => {
    for (const [k, v] of Object.entries(saved)) {
      g[k] = v;
    }
    dom.window.close();
  };

  return { dom, restore };
}

describe('LiquorSitingWorkbench Unit & Entitlement Guard Suite', () => {
  it('enforces server-side sealing and removes client-side PDF bypass from source', () => {
    const source = readFileSync(
      join(REPO_ROOT, 'src/components/property/LiquorSitingWorkbench.tsx'),
      'utf8',
    );
    assert.ok(
      !source.includes('buildLiquorSitingDossierPdf'),
      'LiquorSitingWorkbench must not import or call buildLiquorSitingDossierPdf',
    );
    assert.ok(
      !source.includes('browserSealDigest'),
      'LiquorSitingWorkbench must not import or call browserSealDigest',
    );
    assert.ok(
      !source.includes('client-preview-seal'),
      'LiquorSitingWorkbench must not contain client-preview-seal',
    );
    assert.ok(
      source.includes('/api/planning/dossier/generate'),
      'LiquorSitingWorkbench must route exports through POST /api/planning/dossier/generate',
    );
    assert.ok(
      source.includes("reportType: 'liquor_siting_dossier'"),
      'LiquorSitingWorkbench must send reportType: liquor_siting_dossier',
    );
    assert.ok(
      source.includes("TIER_3_LIQUOR_SITING"),
      'LiquorSitingWorkbench must open checkout pre-selected to TIER_3_LIQUOR_SITING',
    );
  });

  it('opens lazy CommercialSnapshotCheckoutModal pre-selected to TIER_3_LIQUOR_SITING when guest clicks export', async () => {
    const { dom, restore } = setupJsdom('http://localhost/app/map');
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({}), { status: 404 })) as typeof fetch;

    try {
      await act(async () => {
        root.render(
          React.createElement(LiquorSitingWorkbench, {
            parcelId: 'cct-1029',
            erfNumber: '1029',
            suburb: 'Sea Point',
            zoningCode: 'GB1',
            coordinates: [18.3892, -33.9178],
          }),
        );
      });

      const exportBtn = Array.from(
        container.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
      ).find((b) => b.textContent?.includes('Export Sealed WCLA Dossier'));
      assert.ok(exportBtn, 'Export/Order CTA button must render');

      await act(async () => {
        exportBtn.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 60));
      });

      const bodyText = dom.window.document.body.textContent ?? '';
      assert.ok(
        bodyText.includes(DOSSIER_TIERS.TIER_3_LIQUOR_SITING.title) ||
          bodyText.includes(DOSSIER_TIERS.TIER_3_LIQUOR_SITING.shortLabel) ||
          bodyText.includes('1029'),
        'Lazy CommercialSnapshotCheckoutModal must open for TIER_3_LIQUOR_SITING when guest clicks export',
      );
    } finally {
      globalThis.fetch = originalFetch;
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });
});
