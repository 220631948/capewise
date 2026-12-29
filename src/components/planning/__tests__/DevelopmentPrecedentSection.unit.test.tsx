/**
 * ============================================================
 * FILE: src/components/planning/__tests__/DevelopmentPrecedentSection.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying that guests on /app/map receive live building-plan
 *   summaries via GET /api/public/building-plans/screen (instead of a static
 *   HTTP 401 lock card), see a shareable /building-plans link, and can open
 *   pre-filled R199 / R450 CommercialSnapshotCheckoutModal dialogs.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import type { ErfRecord } from '@/types/spatial';
import type { DevelopmentPrecedentResult } from '@/types/developmentPrecedent';
import { DevelopmentPrecedentSection } from '@/components/planning/DevelopmentPrecedentSection';
import { DEVELOPMENT_PRECEDENT_STATUTORY_NOTICE } from '@/services/planning/developmentPrecedentService';

const SAMPLE_FEATURE: ErfRecord = {
  id: 'C0670013000204880000000000',
  erfNumber: '20488',
  suburb: 'HUNTERS CREEK',
  address: '12 Example Road',
  zoning: 'SR1',
  geometry: { type: 'Point', coordinates: [18.42, -33.92] },
  properties: {
    erfNumber: '20488',
    suburb: 'HUNTERS CREEK',
  },
} as unknown as ErfRecord;

const SAMPLE_RESULT: DevelopmentPrecedentResult = {
  parcelSg26: null,
  erfNumber: '20488',
  suburb: 'HUNTERS CREEK',
  evidenceTier: 'TIER_1_OFFICIAL_REGISTER',
  records: [
    {
      caseId: '70432035',
      caseType: 'Building Plan > 500m2',
      typeOfWorkDescription: 'New Residential Dwelling',
      submissionDate: '2019-02-28',
      approvalDate: '2019-04-01',
      commencementDate: null,
      completionDate: null,
      areaOfNewWorkM2: 389,
      numberOfUnits: 2,
      buildingWorkValueZar: 1_450_000,
      financialYear: '19-20',
      districtOffice: 'CENTRAL',
      stage: 'APPROVED',
    },
  ],
  summary: {
    approvalCount: 1,
    approvedCount: 1,
    completedCount: 0,
    totalRecordedAreaM2: 389,
    totalRecordedValueZar: 1_450_000,
    earliestSubmissionDate: '2019-02-28',
    latestSubmissionDate: '2019-02-28',
  },
  unavailableReason: null,
  provenance: {
    provider: 'City of Cape Town',
    dataset: 'Building Plan Approvals 2014 to 2026',
    datasetItemId: 'a9a32e2ecc074b318ee0ad136fb7e2af',
    serviceUrl: 'https://services6.arcgis.com/example/FeatureServer/0/query',
    retrievedAt: '2026-12-28T10:00:00.000Z',
    licence: 'City of Cape Town Open Data Terms of Use',
    attribution: 'City of Cape Town Open Data Portal — Building Plan Approvals',
    registerCoverage: 'Published register coverage: submission dates from 2007-03-06 to 2026-06-23',
  },
  statutoryNotice: DEVELOPMENT_PRECEDENT_STATUTORY_NOTICE,
};

function setupDom(url: string) {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url });
  const keys = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'CustomEvent',
    'NodeFilter',
    'HTMLElement',
    'HTMLInputElement',
    'HTMLTextAreaElement',
    'HTMLSelectElement',
    'HTMLFormElement',
    'SVGElement',
    'Element',
    'Node',
    'MutationObserver',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ] as const;

  const g = globalThis as Record<string, unknown>;
  const saved = new Map<string, unknown>();
  for (const key of keys) saved.set(key, g[key]);

  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.NodeFilter = dom.window.NodeFilter;
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLTextAreaElement = dom.window.HTMLTextAreaElement;
  g.HTMLSelectElement = dom.window.HTMLSelectElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.SVGElement = dom.window.SVGElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    cleanup() {
      for (const [key, val] of saved.entries()) {
        g[key] = val;
      }
      dom.window.close();
    },
  };
}

describe('DevelopmentPrecedentSection — Guest /app/map drawer behavior', () => {
  it('routes guests to /api/public/building-plans/screen, renders live summary, shareable link, and pre-filled R199/R450 checkout hooks', async () => {
    const { dom, cleanup } = setupDom('http://localhost/app/map');

    const requestedUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return new Response(JSON.stringify({ data: SAMPLE_RESULT }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as unknown as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(DevelopmentPrecedentSection, {
              feature: SAMPLE_FEATURE,
              clientDeps: {
                fetchImpl: mockFetch,
                getToken: async () => null,
              },
            }),
          ),
        );
      });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      assert.equal(requestedUrls.length, 1);
      assert.ok(
        requestedUrls[0].startsWith('/api/public/building-plans/screen?'),
        `Guest must call public screener endpoint, got: ${requestedUrls[0]}`,
      );
      assert.ok(
        !container.textContent?.includes('Sign in to view this parcel'),
        'Guest must not see static 401 sign-in lock card',
      );
      assert.ok(
        container.textContent?.includes('1 approval on record'),
        'Live approval summary must render for guest',
      );
      assert.ok(
        container.textContent?.includes('City of Cape Town Open Data Terms of Use'),
        'Full CoCT licence text must render in provenance',
      );

      const screenerLink = container.querySelector('a[href*="/building-plans?"]') as HTMLAnchorElement | null;
      assert.ok(screenerLink, 'Must render shareable /building-plans link');
      assert.ok(screenerLink.getAttribute('href')?.includes('erf=20488'));
      assert.ok(screenerLink.getAttribute('href')?.includes('suburb=HUNTERS+CREEK'));

      const buttons = Array.from<HTMLButtonElement>(container.querySelectorAll('button'));
      const r199Btn = buttons.find((b) => b.textContent?.includes('R199'));
      const r450Btn = buttons.find((b) => b.textContent?.includes('R450'));
      assert.ok(r199Btn, 'Must render R199 factual dossier CTA button');
      assert.ok(r450Btn, 'Must render R450 feasibility dossier CTA button');

      // Clicking R199 opens CommercialSnapshotCheckoutModal pre-filled with erfNumber & suburb
      await act(async () => {
        r199Btn.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });

      const dialogText = dom.window.document.body.textContent ?? '';
      assert.ok(
        dialogText.includes('20488') && dialogText.includes('HUNTERS CREEK'),
        'Checkout modal must be pre-filled with erfNumber and suburb',
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      cleanup();
    }
  });
});
