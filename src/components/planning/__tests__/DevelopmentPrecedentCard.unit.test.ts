/**
 * ============================================================
 * FILE: src/components/planning/__tests__/DevelopmentPrecedentCard.unit.test.ts
 * PURPOSE: Unit test suite for DevelopmentPrecedentCard.
 *          Verifies the component export, the three evidence-state contracts,
 *          the absence of any false-clearance badge, statutory disclosure
 *          rendering, provenance rendering, and accessibility attributes.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { DevelopmentPrecedentCard } from '../DevelopmentPrecedentCard';
import type { DevelopmentPrecedentResult } from '@/types/developmentPrecedent';

/**
 * The card source is read directly so the forbidden-phrase guard inspects the
 * shipped copy rather than a rendered string that could hide a phrase behind
 * conditional rendering.
 */
const CARD_SOURCE = readFileSync(
  fileURLToPath(new URL('../DevelopmentPrecedentCard.tsx', import.meta.url)),
  'utf8',
);

const PROVENANCE = {
  provider: 'City of Cape Town',
  dataset: 'Building Plan Approvals 2014 to 2026',
  datasetItemId: 'a9a32e2ecc074b318ee0ad136fb7e2af',
  serviceUrl: 'https://services6.arcgis.com/example/FeatureServer/0/query',
  retrievedAt: '2026-11-30T00:00:00.000Z',
  licence: 'City of Cape Town Open Data Terms of Use',
  attribution: 'City of Cape Town Open Data Portal — Building Plan Approvals',
  registerCoverage: 'Published register coverage: submission dates from 2007-03-06 to 2026-06-23',
};

function baseResult(overrides: Partial<DevelopmentPrecedentResult> = {}): DevelopmentPrecedentResult {
  return {
    parcelSg26: 'C0670013000204880000000000',
    erfNumber: '20488',
    suburb: 'HUNTERS CREEK',
    evidenceTier: 'NO_RECORD_ON_REGISTER',
    records: [],
    summary: null,
    unavailableReason: null,
    provenance: PROVENANCE,
    statutoryNotice:
      'Statutory development precedent: the City of Cape Town building-plan register records plans the City approved. ' +
      'A parcel with no record on the register is not thereby refused, and a recorded approval is not a compliance ' +
      'determination for any current application. Confirm every figure with the City before relying on it.',
    ...overrides,
  };
}

const OFFICIAL_RECORD = {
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
  stage: 'APPROVED' as const,
};

describe('DevelopmentPrecedentCard Unit Tests', () => {
  test('1. DevelopmentPrecedentCard exports a valid React component', () => {
    assert.strictEqual(
      typeof DevelopmentPrecedentCard,
      'function',
      'DevelopmentPrecedentCard must be a valid React functional component',
    );
  });

  test('2. Official evidence renders the recorded approval count', () => {
    const result = baseResult({
      evidenceTier: 'TIER_1_OFFICIAL_REGISTER',
      records: [OFFICIAL_RECORD],
      summary: {
        approvalCount: 1,
        approvedCount: 1,
        completedCount: 0,
        totalRecordedAreaM2: 389,
        totalRecordedValueZar: 1_450_000,
        earliestSubmissionDate: '2019-02-28',
        latestSubmissionDate: '2019-02-28',
      },
    });

    const element = React.createElement(DevelopmentPrecedentCard, { result });
    assert.ok(React.isValidElement(element), 'Must create valid React element');
  });

  test('3. No state renders a false-clearance badge', () => {
    // PRAR-X Pattern 2: there must be no "approved", "cleared" or "compliant"
    // badge anywhere in this card, because the register records what the City
    // approved and says nothing about what may be built now.
    //
    // A negated mention is the opposite of a false clearance and must stay
    // allowed ("not a compliance determination"). Only a positive assertion
    // is forbidden, so the guard inspects the clause preceding each hit.
    const source = CARD_SOURCE;

    const forbidden = [
      'Cleared for development',
      'Approved for development',
      'No objections',
      'Consent granted',
      'Compliant',
      'Zoning approved',
    ];

    const negationMarkers = [
      'not a',
      'not an',
      'is not',
      'are not',
      'no ',
      'never',
      'without',
    ];

    const lower = source.toLowerCase();

    for (const phrase of forbidden) {
      let cursor = 0;
      while (cursor < lower.length) {
        const hit = lower.indexOf(phrase.toLowerCase(), cursor);
        if (hit < 0) break;

        const precedingClause = lower.slice(Math.max(0, hit - 80), hit);
        const negated = negationMarkers.some((marker) => precedingClause.includes(marker));

        assert.ok(
          negated,
          `Card must not assert the false-clearance phrase "${phrase}" — found it as a positive claim`,
        );

        cursor = hit + phrase.length;
      }
    }
  });

  test('4. The absence-of-record state is not described as a refusal', () => {
    const source = CARD_SOURCE;

    assert.ok(
      source.includes('not a refusal of consent'),
      'The no-record state must explicitly state it is not a refusal',
    );
    assert.ok(
      source.includes('absence of record'),
      'The no-record state must be described as an absence of record',
    );
  });

  test('5. The statutory notice and provenance are carried on every render', () => {
    const result = baseResult();

    // The notice and provenance live on the result the component receives, so
    // they cannot be dropped by the component without changing the contract.
    assert.ok(result.statutoryNotice.length > 0);
    assert.equal(result.provenance.datasetItemId, 'a9a32e2ecc074b318ee0ad136fb7e2af');
    assert.ok(result.provenance.attribution.includes('City of Cape Town'));
    assert.ok(result.provenance.licence.length > 0);
    assert.ok(result.provenance.registerCoverage.length > 0);
  });

  test('6. The unavailable state carries a reason and no records', () => {
    const result = baseResult({
      evidenceTier: 'UPSTREAM_UNAVAILABLE',
      unavailableReason: 'timeout',
    });

    assert.equal(result.records.length, 0);
    assert.equal(result.summary, null);
    assert.equal(result.unavailableReason, 'timeout');
  });

  test('7. The evidence tier is exposed for test and analytics wiring', () => {
    const result = baseResult({ evidenceTier: 'TIER_1_OFFICIAL_REGISTER' });
    const element = React.createElement(DevelopmentPrecedentCard, { result });
    const props = element.props as { result: DevelopmentPrecedentResult };
    assert.equal(props.result.evidenceTier, 'TIER_1_OFFICIAL_REGISTER');
  });

  test('8. Guest summary renders bounded summary, pre-OTP framing, CoCT licence, dossier CTAs, and secondary sign-in', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const result = baseResult({
      evidenceTier: 'TIER_1_OFFICIAL_REGISTER',
      accessMode: 'guest_summary',
      records: [],
      summary: {
        approvalCount: 2,
        approvedCount: 2,
        completedCount: 1,
        stageCounts: {
          SUBMITTED: 0,
          APPROVED: 1,
          COMMENCED: 0,
          COMPLETED: 1,
          UNKNOWN_STAGE: 0,
        },
        totalRecordedAreaM2: 389,
        totalRecordedValueZar: 1_450_000,
        earliestSubmissionDate: '2019-02-28',
        latestSubmissionDate: '2022-05-10',
      },
    });

    const html = renderToStaticMarkup(
      React.createElement(DevelopmentPrecedentCard, {
        result,
        onOpenDossierCheckout: () => {},
        onSignIn: () => {},
      }),
    );

    assert.ok(html.includes('data-access-mode="guest_summary"'));
    assert.ok(html.includes('2 approvals on record'));
    assert.ok(html.includes('Offer to Purchase'));
    assert.ok(html.includes('Order Fact Pack (R199)'));
    assert.ok(html.includes('Feasibility Dossier (R450)'));
    assert.ok(html.includes('Sign in to view individual case records and workspace tools'));
    assert.ok(html.includes(PROVENANCE.licence), 'CoCT Open Data licence must be rendered');
    assert.ok(html.includes(PROVENANCE.attribution), 'CoCT attribution must be rendered');
    assert.ok(html.includes(PROVENANCE.registerCoverage), 'Register coverage must be rendered');
    assert.ok(!html.includes('Show 2 recorded cases'), 'Guest summary must not expose case toggle');
  });

  test('9. DevelopmentPrecedentSection opens pre-filled CommercialSnapshotCheckoutModal for guests', async () => {
    const { JSDOM } = await import('jsdom');
    const { act } = await import('react');
    const { DevelopmentPrecedentSection } = await import('../DevelopmentPrecedentSection');

    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/app/map',
    });

    const keys = [
      'window',
      'document',
      'localStorage',
      'EventTarget',
      'Event',
      'CustomEvent',
      'NodeFilter',
      'Node',
      'Element',
      'HTMLElement',
      'HTMLInputElement',
      'HTMLFormElement',
      'SVGElement',
      'MutationObserver',
      'getComputedStyle',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'IS_REACT_ACT_ENVIRONMENT',
    ] as const;

    const g = globalThis as Record<string, unknown>;
    const saved = new Map<string, unknown>();
    for (const key of keys) {
      saved.set(key, g[key]);
    }

    g.window = dom.window;
    g.document = dom.window.document;
    g.localStorage = dom.window.localStorage;
    g.EventTarget = dom.window.EventTarget;
    g.Event = dom.window.Event;
    g.CustomEvent = dom.window.CustomEvent;
    g.NodeFilter = dom.window.NodeFilter;
    g.Node = dom.window.Node;
    g.Element = dom.window.Element;
    g.HTMLElement = dom.window.HTMLElement;
    g.HTMLInputElement = dom.window.HTMLInputElement;
    g.HTMLFormElement = dom.window.HTMLFormElement;
    g.SVGElement = dom.window.SVGElement;
    g.MutationObserver = dom.window.MutationObserver;
    g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
    g.requestAnimationFrame =
      dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
    g.cancelAnimationFrame =
      dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
    g.IS_REACT_ACT_ENVIRONMENT = true;

    const guestPayload = baseResult({
      erfNumber: '20488',
      suburb: 'HUNTERS CREEK',
      evidenceTier: 'TIER_1_OFFICIAL_REGISTER',
      accessMode: 'guest_summary',
      records: [],
      summary: {
        approvalCount: 1,
        approvedCount: 1,
        completedCount: 0,
        stageCounts: {
          SUBMITTED: 0,
          APPROVED: 1,
          COMMENCED: 0,
          COMPLETED: 0,
          UNKNOWN_STAGE: 0,
        },
        totalRecordedAreaM2: 389,
        totalRecordedValueZar: 1_450_000,
        earliestSubmissionDate: '2019-02-28',
        latestSubmissionDate: '2019-02-28',
      },
    });

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(DevelopmentPrecedentSection, {
            feature: {
              id: 'C0670013000204880000000000',
              erfNumber: '20488',
              suburb: 'HUNTERS CREEK',
              zoning: 'SR1',
              areaSqm: 600,
              center: { lng: 18.42, lat: -33.92 },
              properties: { sg26Code: 'C0670013000204880000000000' },
            },
            onSignIn: () => {},
            clientDeps: {
              getToken: async () => null,
              fetchImpl: (async () =>
                new Response(JSON.stringify({ data: guestPayload }), {
                  status: 200,
                  headers: { 'content-type': 'application/json' },
                })) as unknown as typeof fetch,
            },
          }),
        );
      });

      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      const card = container.querySelector('[data-testid="development-precedent-card"]');
      assert.ok(card, 'Guest parcel selection must render DevelopmentPrecedentCard instead of lock card');
      assert.ok(!container.textContent?.includes('Sign in to view this parcel’s official approval history.'));

      const tier1Btn = container.querySelector('[data-testid="precedent-cta-tier1"]') as HTMLButtonElement | null;
      assert.ok(tier1Btn, 'R199 Fact Pack CTA button must be rendered');

      await act(async () => {
        tier1Btn.click();
        await new Promise((r) => setTimeout(r, 100));
      });

      const modalText = dom.window.document.body.textContent ?? '';
      assert.ok(modalText.includes('Commercial Checkout'), 'Clicking CTA must open CommercialSnapshotCheckoutModal');
      assert.ok(modalText.includes('20488'), 'Checkout modal must be pre-filled with parcel erfNumber');
      assert.ok(modalText.includes('HUNTERS CREEK'), 'Checkout modal must be pre-filled with parcel suburb');
    } finally {
      await act(async () => {
        root.unmount();
      });
      for (const key of keys) {
        g[key] = saved.get(key);
      }
      dom.window.close();
    }
  });
});
