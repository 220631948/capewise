/**
 * ============================================================
 * FILE: src/pages/__tests__/BuildingPlanScreenerPage.unit.test.tsx
 * PURPOSE:
 *   SSR and interactive jsdom unit tests for /building-plans
 *   (BuildingPlanScreenerPage):
 *     - SSR render without errors
 *     - ?erf=&suburb= auto-lookup across TIER_1_OFFICIAL_REGISTER,
 *       NO_RECORD_ON_REGISTER, and UPSTREAM_UNAVAILABLE states
 *     - Form submit URL query sync
 *     - Pre-OTP risk guidance and strict non-clearance compliance guard
 *     - Pre-filled R199 / R450 checkout modal triggers and /app/map deep link
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import {
  BuildingPlanScreenerPage,
  buildBuildingPlansPath,
} from '@/pages/BuildingPlanScreenerPage';
import type { DevelopmentPrecedentResult } from '@/types/developmentPrecedent';
import { DEVELOPMENT_PRECEDENT_STATUTORY_NOTICE } from '@/services/planning/developmentPrecedentService';

const PAGE_SOURCE = readFileSync(
  fileURLToPath(new URL('../BuildingPlanScreenerPage.tsx', import.meta.url)),
  'utf8',
);

const PROVENANCE = {
  provider: 'City of Cape Town',
  dataset: 'Building Plan Approvals 2014 to 2026',
  datasetItemId: 'a9a32e2ecc074b318ee0ad136fb7e2af',
  serviceUrl: 'https://services6.arcgis.com/example/FeatureServer/0/query',
  retrievedAt: '2026-12-28T10:00:00.000Z',
  licence: 'City of Cape Town Open Data Terms of Use (capetown.gov.za/General/Terms-of-use-open-data)',
  attribution: 'City of Cape Town Open Data Portal — Building Plan Approvals',
  registerCoverage: 'Published register coverage: submission dates from 2007-03-06 to 2026-06-23',
};

function makeResult(
  tier: DevelopmentPrecedentResult['evidenceTier'],
  overrides: Partial<DevelopmentPrecedentResult> = {},
): DevelopmentPrecedentResult {
  return {
    parcelSg26: null,
    erfNumber: '20488',
    suburb: 'HUNTERS CREEK',
    evidenceTier: tier,
    records:
      tier === 'TIER_1_OFFICIAL_REGISTER'
        ? [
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
          ]
        : [],
    summary:
      tier === 'TIER_1_OFFICIAL_REGISTER'
        ? {
            approvalCount: 1,
            approvedCount: 1,
            completedCount: 0,
            totalRecordedAreaM2: 389,
            totalRecordedValueZar: 1_450_000,
            earliestSubmissionDate: '2019-02-28',
            latestSubmissionDate: '2019-02-28',
          }
        : null,
    unavailableReason: tier === 'UPSTREAM_UNAVAILABLE' ? 'upstream_error' : null,
    provenance: PROVENANCE,
    statutoryNotice: DEVELOPMENT_PRECEDENT_STATUTORY_NOTICE,
    ...overrides,
  };
}

describe('BuildingPlanScreenerPage Unit Tests', () => {
  it('renders cleanly via SSR with pre-OTP guidance, R199/R450 hooks, and /app/map deep link', () => {
    const html = renderToStaticMarkup(
      React.createElement(MemoryRouter, null, React.createElement(BuildingPlanScreenerPage)),
    );

    assert.ok(html.includes('Cape Town Building Plan Approval Screener'));
    assert.ok(html.includes('Pre-Offer-to-Purchase risk guidance'));
    assert.ok(html.includes('R199'));
    assert.ok(html.includes('R450'));
    assert.ok(html.includes('/app/map'));
    assert.equal(
      buildBuildingPlansPath('20488', 'HUNTERS CREEK'),
      '/building-plans?erf=20488&suburb=HUNTERS+CREEK',
    );
  });

  it('never displays false-clearance or bank-submission warranty badges in page copy', () => {
    const forbidden = [
      'approved for otp',
      'cleared for development',
      'bank-submission warranty',
      'certified compliant',
    ];
    const lower = PAGE_SOURCE.toLowerCase();
    for (const phrase of forbidden) {
      assert.ok(!lower.includes(phrase), `Forbidden phrase "${phrase}" found in BuildingPlanScreenerPage.tsx`);
    }
  });

  it('auto-screens ?erf=20488&suburb=HUNTERS%20CREEK and displays TIER_1_OFFICIAL_REGISTER with provenance and statutory notice', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/building-plans?erf=20488&suburb=HUNTERS%20CREEK',
    });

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

    const mockFetch = (async () =>
      new Response(JSON.stringify({ data: makeResult('TIER_1_OFFICIAL_REGISTER') }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch;

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/building-plans?erf=20488&suburb=HUNTERS%20CREEK'] },
            React.createElement(BuildingPlanScreenerPage, {
              clientDeps: { fetchImpl: mockFetch },
            }),
          ),
        );
      });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 25));
      });

      const card = container.querySelector('[data-testid="development-precedent-card"]');
      assert.ok(card, 'DevelopmentPrecedentCard must render');
      assert.equal(card.getAttribute('data-evidence-tier'), 'TIER_1_OFFICIAL_REGISTER');
      assert.ok(container.textContent?.includes('1 approval on record'));
      assert.ok(container.textContent?.includes(DEVELOPMENT_PRECEDENT_STATUTORY_NOTICE));
      assert.ok(container.textContent?.includes('City of Cape Town Open Data Terms of Use'));

      // Clicking R450 opens CommercialSnapshotCheckoutModal pre-filled
      const r450Btn = Array.from<HTMLButtonElement>(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Order Feasibility Dossier (R450)'),
      );
      assert.ok(r450Btn, 'Must render R450 Feasibility Dossier CTA');

      await act(async () => {
        r450Btn.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 50));
      });

      const bodyText = dom.window.document.body.textContent ?? '';
      assert.ok(bodyText.includes('20488') && bodyText.includes('HUNTERS CREEK'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      for (const [key, val] of saved.entries()) {
        g[key] = val;
      }
      dom.window.close();
    }
  });

  it('renders NO_RECORD_ON_REGISTER and UPSTREAM_UNAVAILABLE fail-closed states with retry option and URL sync', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/building-plans',
    });

    const g = globalThis as Record<string, unknown>;
    const prevWindow = g.window;
    const prevDocument = g.document;
    const prevNode = g.Node;
    const prevElement = g.Element;
    const prevHTMLElement = g.HTMLElement;
    const prevFormData = g.FormData;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;

    g.window = dom.window;
    g.document = dom.window.document;
    g.Node = dom.window.Node;
    g.Element = dom.window.Element;
    g.HTMLElement = dom.window.HTMLElement;
    g.FormData = dom.window.FormData;
    g.IS_REACT_ACT_ENVIRONMENT = true;

    let callCount = 0;
    const mockFetch = (async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(
          JSON.stringify({
            code: 'UPSTREAM_UNAVAILABLE',
            data: makeResult('UPSTREAM_UNAVAILABLE', { erfNumber: '1293', suburb: 'SCOTTSDENE' }),
          }),
          { status: 502, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          data: makeResult('NO_RECORD_ON_REGISTER', { erfNumber: '1293', suburb: 'SCOTTSDENE' }),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    let latestSearch = '';
    const LocationObserver: React.FC = () => {
      const loc = useLocation();
      latestSearch = loc.search;
      return null;
    };

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    const setNativeValue = (el: HTMLInputElement, value: string) => {
      const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')?.set;
      setter?.call(el, value);
      el.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    };

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/building-plans'] },
            React.createElement(BuildingPlanScreenerPage, {
              clientDeps: { fetchImpl: mockFetch },
            }),
            React.createElement(LocationObserver),
          ),
        );
      });

      const erfInput = container.querySelector('#screener-erf-input') as HTMLInputElement;
      const suburbInput = container.querySelector('#screener-suburb-input') as HTMLInputElement;
      const form = container.querySelector('form') as HTMLFormElement;

      await act(async () => {
        setNativeValue(erfInput, '1293');
        setNativeValue(suburbInput, 'SCOTTSDENE');
      });

      await act(async () => {
        form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 25));
      });

      // URL synced on submit
      const synced = new URLSearchParams(latestSearch);
      assert.equal(synced.get('erf'), '1293');
      assert.equal(synced.get('suburb'), 'SCOTTSDENE');

      // First response is UPSTREAM_UNAVAILABLE with retry button
      const card1 = container.querySelector('[data-testid="development-precedent-card"]');
      assert.equal(card1?.getAttribute('data-evidence-tier'), 'UPSTREAM_UNAVAILABLE');
      const retryBtn = Array.from<HTMLButtonElement>(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Retry lookup'),
      );
      assert.ok(retryBtn, 'UPSTREAM_UNAVAILABLE state must offer Retry lookup button');

      // Retry transitions to NO_RECORD_ON_REGISTER
      await act(async () => {
        retryBtn.click();
      });
      await act(async () => {
        await new Promise((r) => setTimeout(r, 25));
      });

      const card2 = container.querySelector('[data-testid="development-precedent-card"]');
      assert.equal(card2?.getAttribute('data-evidence-tier'), 'NO_RECORD_ON_REGISTER');
      assert.ok(container.textContent?.includes('No approval history on record'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      g.window = prevWindow;
      g.document = prevDocument;
      g.Node = prevNode;
      g.Element = prevElement;
      g.HTMLElement = prevHTMLElement;
      g.FormData = prevFormData;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    }
  });
});
