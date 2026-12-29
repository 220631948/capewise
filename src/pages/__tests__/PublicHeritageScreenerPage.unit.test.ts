/**
 * ============================================================
 * FILE: src/pages/__tests__/PublicHeritageScreenerPage.unit.test.ts
 * PURPOSE:
 *   Unit and jsdom interactive tests for PublicHeritageScreenerPage (/heritage)
 *   and heritageScreenerUrl helpers: SSR rendering, URL query param hydration
 *   and sync (?erf=, ?suburb=, ?yearBuilt=), fallback provenance display,
 *   statutory disclaimer & POPIA notice rendering, and R450 Tier 2
 *   CommercialSnapshotCheckoutModal handoff.
 *
 * ARCHITECTURE ROLE:
 *   CI-safe Node test suite discovered by scripts/qa/run-discovered-tests.mjs.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { PublicHeritageScreenerPage } from '@/pages/PublicHeritageScreenerPage';
import { HERITAGE_STATUTORY_DISCLAIMER } from '@/services/planning/heritageDisclaimer';
import {
  SAMPLE_SEA_POINT_PDF_HREF,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import {
  buildHeritageScreenerPath,
  parseHeritageExtentM2,
  parseHeritageYearBuilt,
} from '@/utils/heritageScreenerUrl';
import type { PublicHeritageScreenResponse } from '@/server/routes/publicHeritageRoute';

function buildMockScreeningResponse(
  overrides: Partial<PublicHeritageScreenResponse> = {}
): PublicHeritageScreenResponse {
  return {
    success: true,
    timestamp: '2026-12-28T12:00:00.000Z',
    parcel: {
      parcelId: 'wcgp-6721',
      erfNumber: '6721',
      sg26Code: null,
      suburb: 'Cape Town CBD',
      municipality: 'City of Cape Town',
      zoning: 'GB7',
      extentM2: 850,
      coordinates: [18.422, -33.923],
      provenance: 'DEMO_FIXTURE_CADASTRE',
    },
    assessment: {
      verdict: 'INSIDE_MAPPED_HPOZ',
      status: 'inside',
      zoneId: 'hpoz-cct-central-stgeorges',
      zoneName: "Cape Town Central & St George's Historic Precinct",
      grade: 'Grade 2',
      protectionTier: 'Provincial',
      permitRequired: true,
      advisoryReview: true,
      distanceMeters: 0,
      provenanceNote: 'Evaluated against 5 promulgated static HPOZ precincts.',
      proclamationGazette: 'Provincial Gazette 7522 (Notice 2015/112)',
      section34: {
        yearBuilt: 1935,
        ageYears: 91,
        isStructureAge60Plus: true,
        source: 'user-entered',
        section34Triggered: true,
        advisoryNotice:
          'Structure built in 1935 (91 years old) triggers NHRA Section 34.',
      },
      isStructureAge60Plus: true,
      structureAgeYears: 91,
      datasetId: 'cct-heritage-overlay-v1',
      datasetVersionDate: '2025-06-30',
      retrievedAt: '2026-12-28T12:00:00.000Z',
      dataSource: 'cct-hpoz-static-seed',
      liveFallbackReason: 'Upstream ODP_SPLIT_3 timeout',
    },
    blockers: {
      verdict: 'PROVISIONAL_SCENARIO_CAP',
      hasFatalBlocker: true,
      fatalBlockersCount: 1,
      conditionalGatesCount: 0,
      approvalPathway: 'Ministerial / SAHRA Heritage Consent Required',
      evidenceStatus: 'DEMO_FIXTURE_SPATIAL',
      findings: [
        {
          key: 'HERITAGE_GRADE_1_OR_2',
          name: 'Provincial / National Heritage Site (Grade 1/2)',
          statute: 'National Heritage Resources Act (Act 25 of 1999) NHRA Section 27',
          severity: 'FATAL_BLOCKER',
          reason: 'Erf intersects a declared National or Provincial Heritage Site.',
          active: true,
          scoreDeduction: 0,
          statutoryNotice: 'Declared National/Provincial Heritage Site.',
        },
        {
          key: 'HERITAGE_STRUCTURE_60YR',
          name: 'Heritage Resource Protection (Structure Age >= 60 Years)',
          statute: 'National Heritage Resources Act (Act 25 of 1999) NHRA Section 34',
          severity: 'CONDITIONAL_GATE',
          reason: 'Structures older than 60 years require HWC permit.',
          active: false,
          scoreDeduction: 10,
          statutoryNotice: 'NHRA Section 34 permit required.',
        },
      ],
      statutoryNotices: [],
    },
    section38: {
      triggered: false,
      thresholdM2: 5000,
      extentM2: 850,
      notice: 'Site extent (850 m²) is below the 5,000 m² single-erf NID threshold.',
    },
    requiredApprovals: [
      'SAHRA / Heritage Western Cape (HWC) formal heritage permit under NHRA Section 27',
      'City of Cape Town Environmental & Heritage Management (E&HM) HPOZ consent under MPBL',
    ],
    hasRenovationRiskTrigger: true,
    provenance: {
      dataSource: 'cct-hpoz-static-seed',
      datasetId: 'cct-heritage-overlay-v1',
      datasetVersionDate: '2025-06-30',
      retrievedAt: '2026-12-28T12:00:00.000Z',
      liveFallbackReason: 'Upstream ODP_SPLIT_3 timeout',
      parcelProvenance: 'DEMO_FIXTURE_CADASTRE',
    },
    disclaimer: HERITAGE_STATUTORY_DISCLAIMER,
    popiaNotice: getPopiaWarrantyNotice(),
    ...overrides,
  };
}

describe('PublicHeritageScreenerPage & URL Utility Unit Suite', () => {
  it('parses and builds /heritage URL query parameters cleanly', () => {
    assert.equal(parseHeritageYearBuilt('1955'), 1955);
    assert.equal(parseHeritageYearBuilt('1500'), undefined);
    assert.equal(parseHeritageExtentM2('5200'), 5200);
    assert.equal(parseHeritageExtentM2('-10'), undefined);

    const path = buildHeritageScreenerPath({
      erf: '6721',
      suburb: 'Cape Town CBD',
      yearBuilt: 1935,
    });
    assert.equal(path, '/heritage?erf=6721&suburb=Cape+Town+CBD&yearBuilt=1935');
  });

  it('renders PublicHeritageScreenerPage via SSR with disclaimer, POPIA notice, and sample PDF link', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/heritage'] },
        React.createElement(PublicHeritageScreenerPage)
      )
    );
    assert.ok(html.includes('Cape Town Heritage'));
    assert.ok(html.includes('Section 34'));
    assert.ok(html.includes(SAMPLE_SEA_POINT_PDF_HREF));
    assert.ok(html.includes('POPIA Notice:'));
    assert.ok(html.includes('STATUTORY ADVISORY:'));
  });

  it('jsdom: hydrates URL params, renders fallback provenance + statutory disclaimer, and opens R450 Tier 2 checkout modal with prefilled parcel', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/heritage?erf=6721&suburb=Cape+Town+CBD&yearBuilt=1935',
    });

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevFetch = globalThis.fetch;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
    const prevNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const prevHTMLElement = globalThis.HTMLElement;
    const prevElement = globalThis.Element;
    const prevDocumentCtor = globalThis.Document;
    const prevEventTarget = globalThis.EventTarget;
    const prevNodeFilter = globalThis.NodeFilter;
    const prevSVGElement = globalThis.SVGElement;
    const prevNode = globalThis.Node;
    const prevEvent = globalThis.Event;
    const prevCustomEvent = globalThis.CustomEvent;
    const prevKeyboardEvent = globalThis.KeyboardEvent;
    const prevMouseEvent = globalThis.MouseEvent;
    const prevFocusEvent = globalThis.FocusEvent;
    const prevGetComputedStyle = globalThis.getComputedStyle;
    const prevMutationObserver = globalThis.MutationObserver;
    const prevResizeObserver = globalThis.ResizeObserver;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCaf = globalThis.cancelAnimationFrame;

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(globalThis, 'navigator', {
      value: dom.window.navigator,
      configurable: true,
      writable: true,
    });
    (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
    (globalThis as Record<string, unknown>).Element = dom.window.Element;
    (globalThis as Record<string, unknown>).Document = dom.window.Document;
    (globalThis as Record<string, unknown>).EventTarget = dom.window.EventTarget;
    (globalThis as Record<string, unknown>).NodeFilter = dom.window.NodeFilter;
    (globalThis as Record<string, unknown>).SVGElement = dom.window.SVGElement;
    (globalThis as Record<string, unknown>).Node = dom.window.Node;
    (globalThis as Record<string, unknown>).Event = dom.window.Event;
    (globalThis as Record<string, unknown>).CustomEvent = dom.window.CustomEvent;
    (globalThis as Record<string, unknown>).KeyboardEvent = dom.window.KeyboardEvent;
    (globalThis as Record<string, unknown>).MouseEvent = dom.window.MouseEvent;
    (globalThis as Record<string, unknown>).FocusEvent = dom.window.FocusEvent;
    (globalThis as Record<string, unknown>).getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
    (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
    (globalThis as Record<string, unknown>).ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    (globalThis as Record<string, unknown>).requestAnimationFrame = (cb: FrameRequestCallback) =>
      setTimeout(() => cb(Date.now()), 0) as unknown as number;
    (globalThis as Record<string, unknown>).cancelAnimationFrame = (id: number) =>
      clearTimeout(id);

    const requestedUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(urlStr);
      return new Response(JSON.stringify(buildMockScreeningResponse()), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    let latestSearch = '';
    const LocationObserver: React.FC = () => {
      const loc = useLocation();
      latestSearch = loc.search;
      return null;
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/heritage?erf=6721&suburb=Cape+Town+CBD&yearBuilt=1935'] },
            React.createElement(LocationObserver),
            React.createElement(PublicHeritageScreenerPage)
          )
        );
      });

      // Flush async fetch + state updates
      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      assert.ok(
        requestedUrls.some(
          (u) =>
            u.includes('/api/public/heritage/screen') &&
            u.includes('erf=6721') &&
            u.includes('yearBuilt=1935')
        ),
        `Expected hydrated URL params to trigger public heritage API, got: ${requestedUrls.join(', ')}`
      );

      const text = container.textContent || '';
      assert.ok(text.includes('INSIDE_MAPPED_HPOZ'), 'Should display canonical HPOZ verdict');
      assert.ok(text.includes('cct-hpoz-static-seed'), 'Should display static fallback provenance');
      assert.ok(text.includes('Upstream ODP_SPLIT_3 timeout'), 'Should display fallback reason');
      assert.ok(text.includes('STATUTORY ADVISORY:'), 'Should render statutory disclaimer');
      assert.ok(text.includes('POPIA Notice:'), 'Should render POPIA notice');
      assert.ok(
        latestSearch.includes('erf=6721') && latestSearch.includes('yearBuilt=1935'),
        `Expected URL search params to remain synced, got: ${latestSearch}`
      );

      // Click the R450 Tier 2 CTA button
      const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
      const ctaButton = buttons.find((b) =>
        (b.textContent || '').includes('Order R450 Tier 2 Dossier')
      );
      assert.ok(ctaButton, 'Renovation risk CTA button must render');

      await act(async () => {
        ctaButton.click();
      });

      // Allow lazy-loaded CommercialSnapshotCheckoutModal to resolve and mount
      await act(async () => {
        await new Promise((r) => setTimeout(r, 80));
      });

      const dialogText = dom.window.document.body.textContent || '';
      assert.ok(
        dialogText.includes('R450') && dialogText.includes('6721') && dialogText.includes('Cape Town CBD'),
        'Opening checkout modal should pre-select Tier 2 (R450) and prefill Erf 6721 + Cape Town CBD'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.window.close();
      globalThis.fetch = prevFetch;
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      if (prevNavigator) {
        Object.defineProperty(globalThis, 'navigator', prevNavigator);
      }
      (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
      (globalThis as Record<string, unknown>).Element = prevElement;
      (globalThis as Record<string, unknown>).Document = prevDocumentCtor;
      (globalThis as Record<string, unknown>).EventTarget = prevEventTarget;
      (globalThis as Record<string, unknown>).NodeFilter = prevNodeFilter;
      (globalThis as Record<string, unknown>).SVGElement = prevSVGElement;
      (globalThis as Record<string, unknown>).Node = prevNode;
      (globalThis as Record<string, unknown>).Event = prevEvent;
      (globalThis as Record<string, unknown>).CustomEvent = prevCustomEvent;
      (globalThis as Record<string, unknown>).KeyboardEvent = prevKeyboardEvent;
      (globalThis as Record<string, unknown>).MouseEvent = prevMouseEvent;
      (globalThis as Record<string, unknown>).FocusEvent = prevFocusEvent;
      (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
      (globalThis as Record<string, unknown>).MutationObserver = prevMutationObserver;
      (globalThis as Record<string, unknown>).ResizeObserver = prevResizeObserver;
      (globalThis as Record<string, unknown>).requestAnimationFrame = prevRaf;
      (globalThis as Record<string, unknown>).cancelAnimationFrame = prevCaf;
    }
  });
});
