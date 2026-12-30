/**
 * ============================================================
 * FILE: src/pages/__tests__/SiteAssemblyCalculatorPage.unit.test.ts
 * PURPOSE:
 *   Unit and interactive jsdom tests for the public /site-assembly
 *   consolidation calculator: URL query parser/serializer, synthetic
 *   client-side assembly adapter, and SiteAssemblyCalculatorPage rendering.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, useLocation } from 'react-router';
import { JSDOM } from 'jsdom';
import { SiteAssemblyCalculatorPage } from '@/pages/SiteAssemblyCalculatorPage';
import {
  buildSiteAssemblyPath,
  buildSiteAssemblySearchParams,
  DEFAULT_SHARED_BOUNDARY_METERS,
  parseSiteAssemblyBoundary,
  parseSiteAssemblyBuiltGfa,
  parseSiteAssemblyErven,
  parseSiteAssemblyQuery,
  type SiteAssemblyCalculatorState,
} from '@/utils/siteAssemblyCalculatorUrl';
import {
  buildIndicativeAssemblyEvaluation,
  evaluatePublicSiteAssembly,
} from '@/utils/siteAssemblyCalculatorAdapter';

describe('Public /site-assembly URL Parser & Serializer', () => {
  it('parses valid 2 to 4 erven, clamps beyond 4, and rejects malformed inputs', () => {
    const two = parseSiteAssemblyErven('SR1:550,SR1:550');
    assert.ok(two);
    assert.equal(two.length, 2);
    assert.deepEqual(
      two.map((p) => [p.zoningCode, p.areaSqm]),
      [
        ['SR1', 550],
        ['SR1', 550],
      ]
    );

    const fiveClamped = parseSiteAssemblyErven('sr1:400,sr2:450,gr2:500,mu1:600,gb1:700');
    assert.ok(fiveClamped);
    assert.equal(fiveClamped.length, 4);
    assert.deepEqual(
      fiveClamped.map((p) => p.zoningCode),
      ['SR1', 'SR2', 'GR2', 'MU1']
    );

    // Fewer than 2 valid parcels -> undefined
    assert.equal(parseSiteAssemblyErven('SR1:550'), undefined);
    assert.equal(parseSiteAssemblyErven('INVALID:550,SR1:-10'), undefined);
    assert.equal(parseSiteAssemblyErven(''), undefined);
    assert.equal(parseSiteAssemblyErven(null), undefined);
  });

  it('validates boundary and built GFA query parameters with safe bounds', () => {
    assert.equal(parseSiteAssemblyBoundary('32.5'), 32.5);
    assert.equal(parseSiteAssemblyBoundary('0'), 0);
    assert.equal(parseSiteAssemblyBoundary('-5'), undefined);
    assert.equal(parseSiteAssemblyBoundary('99999'), undefined);

    assert.equal(parseSiteAssemblyBuiltGfa('450'), 450);
    assert.equal(parseSiteAssemblyBuiltGfa('0'), 0);
    assert.equal(parseSiteAssemblyBuiltGfa('-10'), undefined);
    assert.equal(parseSiteAssemblyBuiltGfa(''), undefined);
    assert.equal(parseSiteAssemblyBuiltGfa(null), undefined);
  });

  it('round-trips a full 3-erf split-zoned scenario through URLSearchParams', () => {
    const state: SiteAssemblyCalculatorState = {
      parcels: [
        { id: 'erf-1', zoningCode: 'SR1', areaSqm: 500 },
        { id: 'erf-2', zoningCode: 'SR1', areaSqm: 500 },
        { id: 'erf-3', zoningCode: 'GR2', areaSqm: 600 },
      ],
      sharedBoundaryMeters: 42.5,
      existingBuiltGfaSqm: 380,
    };

    const params = buildSiteAssemblySearchParams(state);
    assert.equal(params.get('erven'), 'SR1:500,SR1:500,GR2:600');
    assert.equal(params.get('boundary'), '42.5');
    assert.equal(params.get('built'), '380');

    const restored = parseSiteAssemblyQuery(params);
    assert.equal(restored.parcels.length, 3);
    assert.deepEqual(
      restored.parcels.map((p) => [p.zoningCode, p.areaSqm]),
      [
        ['SR1', 500],
        ['SR1', 500],
        ['GR2', 600],
      ]
    );
    assert.equal(restored.sharedBoundaryMeters, 42.5);
    assert.equal(restored.existingBuiltGfaSqm, 380);

    const path = buildSiteAssemblyPath(state);
    assert.ok(path.startsWith('/site-assembly?'));
  });

  it('falls back to default 2 x 550m² SR1 erven when query is empty', () => {
    const state = parseSiteAssemblyQuery(new URLSearchParams());
    assert.equal(state.parcels.length, 2);
    assert.equal(state.parcels[0].zoningCode, 'SR1');
    assert.equal(state.parcels[0].areaSqm, 550);
    assert.equal(state.sharedBoundaryMeters, DEFAULT_SHARED_BOUNDARY_METERS);
    assert.equal(state.existingBuiltGfaSqm, null);
  });
});

describe('Public /site-assembly Synthetic Assembly Adapter', () => {
  it('computes Item 21 uplift, Item 22 setback expansion, 1,000m² rezoning ladder, and MPBL Item 139 advisory for 2 x 550m² SR1 erven', () => {
    const input = {
      parcels: [
        { id: 'erf-1', zoningCode: 'SR1' as const, areaSqm: 550 },
        { id: 'erf-2', zoningCode: 'SR1' as const, areaSqm: 550 },
      ],
      sharedBoundaryMeters: 25,
      existingBuiltGfaSqm: null,
    };

    const syntheticEval = buildIndicativeAssemblyEvaluation(input);
    assert.equal(syntheticEval.isContiguous, true);
    assert.equal(syntheticEval.totalAssembledAreaSqm, 1100);
    assert.equal(syntheticEval.internalCommonBoundaryLengthMeters, 25);
    assert.equal(syntheticEval.parcels?.length, 2);

    const result = evaluatePublicSiteAssembly(input);
    assert.equal(result.ok, true);
    assert.equal(result.baseline.totalAreaSqm, 1100);
    // Two 550m² SR1 erven: 450 + 450 = 900m² baseline; consolidated 1,100m² -> 1,100m² permissible GFA
    assert.equal(result.baseline.totalPermissibleGfaSqm, 900);
    assert.equal(result.consolidated.permissibleGfaSqm, 1100);
    assert.equal(result.lift.gfaLiftSqm, 200);
    assert.equal(result.lift.gfaLiftPercent, 22.22);
    // Item 22 dissolved setback expansion > 0
    assert.ok(result.lift.footprintExpansionSqm > 0);
    // Provenance fails closed to assumed vacant when no built GFA override is supplied
    assert.equal(result.lift.provenance, 'PROVENANCE_ASSUMED_VACANT');
    assert.ok(result.lift.advisories.some((a) => a.includes('BUILT_BULK_UNVERIFIED')));
    // 1,000m² rezoning ladder threshold met for all 4 zones
    assert.equal(result.rezoningLadder.length, 4);
    assert.deepEqual(
      result.rezoningLadder.map((r) => r.zoneCode),
      ['GR2', 'GR4', 'MU1', 'GB1']
    );
    assert.ok(result.rezoningLadder.every((r) => r.thresholdMet === true));
    // MPBL Item 139 DC advisory triggered with no fabricated Rand tariff
    assert.equal(result.developmentCharges.applicable, true);
    assert.ok(result.developmentCharges.statutoryReference.includes('Item 139'));
    assert.ok(!/R\s?\d/.test(result.developmentCharges.disclaimer));
  });

  it('respects user built-GFA override and flags overbulk non-conforming use', () => {
    const withHeadroom = evaluatePublicSiteAssembly({
      parcels: [
        { id: 'erf-1', zoningCode: 'SR1', areaSqm: 550 },
        { id: 'erf-2', zoningCode: 'SR1', areaSqm: 550 },
      ],
      sharedBoundaryMeters: 20,
      existingBuiltGfaSqm: 500,
    });
    assert.equal(withHeadroom.lift.provenance, 'PROVENANCE_USER_OVERRIDE');
    assert.equal(withHeadroom.lift.unutilizedHeadroomSqm, 600);
    assert.ok(!withHeadroom.lift.advisories.some((a) => a.includes('BUILT_BULK_UNVERIFIED')));

    const overbulk = evaluatePublicSiteAssembly({
      parcels: [
        { id: 'erf-1', zoningCode: 'SR1', areaSqm: 550 },
        { id: 'erf-2', zoningCode: 'SR1', areaSqm: 550 },
      ],
      sharedBoundaryMeters: 20,
      existingBuiltGfaSqm: 1400,
    });
    assert.equal(overbulk.lift.unutilizedHeadroomSqm, 0);
    assert.ok(overbulk.lift.advisories.some((a) => a.includes('NON_CONFORMING_EXISTING_OVERBULK')));
  });

  it('flags split-zoning MPBL Section 42(a) advisory and below-1,000m² rezoning threshold', () => {
    const splitZoned = evaluatePublicSiteAssembly({
      parcels: [
        { id: 'erf-1', zoningCode: 'SR1', areaSqm: 400 },
        { id: 'erf-2', zoningCode: 'GR2', areaSqm: 450 },
      ],
      sharedBoundaryMeters: 18,
    });
    assert.equal(splitZoned.ok, true);
    assert.equal(splitZoned.consolidated.isSplitZoned, true);
    assert.ok(
      splitZoned.lift.advisories.some(
        (a) => a.includes('SPLIT_ZONING_APPLICATION_REQUIRED') && a.includes('MPBL Section 42(a)')
      )
    );
    assert.ok(splitZoned.rezoningLadder.every((r) => r.thresholdMet === false));
  });
});

describe('SiteAssemblyCalculatorPage SSR & Interactive Rendering', () => {
  it('renders unauthenticated via SSR with unlocked metrics, locked B2B cards, CTAs, and compliance disclaimers', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/site-assembly'] },
        React.createElement(SiteAssemblyCalculatorPage)
      )
    );

    const normalizedHtml = html.replace(/\u00a0/g, ' ');

    // Header & unlocked results
    assert.ok(normalizedHtml.includes('Cape Town Site Assembly'));
    assert.ok(normalizedHtml.includes('1,100') || normalizedHtml.includes('1 100'));
    assert.ok(normalizedHtml.includes('GR2'));
    assert.ok(normalizedHtml.includes('GR4'));
    assert.ok(normalizedHtml.includes('MU1'));
    assert.ok(normalizedHtml.includes('GB1'));
    assert.ok(normalizedHtml.includes('MPBL Item 139'));

    // Locked B2B panels
    assert.ok(normalizedHtml.includes('Cadastral Rook Contiguity'));
    assert.ok(normalizedHtml.includes('50 mm Sliver'));
    assert.ok(normalizedHtml.includes('Servitude, Title Deed'));
    assert.ok(normalizedHtml.includes('Cryptographically Sealed Feasibility Pack'));

    // Conversion CTAs (R450 Tier 2 + Pro R299, Team R660, Enterprise R1,990)
    assert.ok(normalizedHtml.includes('R450'));
    assert.ok(normalizedHtml.includes('R299'));
    assert.ok(normalizedHtml.includes('R660'));
    assert.ok(normalizedHtml.includes('1,990') || normalizedHtml.includes('1 990'));

    // Compliance disclaimers (WD_STAT_01_NO_PI_CLEARED=false POPIA notice & indicative disclaimer)
    assert.ok(normalizedHtml.includes('WD-STAT-01'));
    assert.ok(
      normalizedHtml.includes('assume physical contiguity') ||
        normalizedHtml.includes('assume contiguity')
    );
  });

  it('restores shared split-zoned URL query params on reload via SSR', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        {
          initialEntries: [
            '/site-assembly?erven=SR1:500,SR1:500,GR2:600&boundary=40&built=350',
          ],
        },
        React.createElement(SiteAssemblyCalculatorPage)
      )
    );

    assert.ok(html.includes('3 of 4'));
    assert.ok(html.includes('Split-Zoned Assemblage'));
    assert.ok(html.includes('MPBL Section 42(a)'));
    assert.ok(html.includes('User Built-Bulk Override'));
  });

  it('jsdom: adds and removes erven (2..4) and syncs URL query parameters live', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
      url: 'http://localhost/site-assembly',
    });

    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

    (globalThis as Record<string, unknown>).window = dom.window;
    (globalThis as Record<string, unknown>).document = dom.window.document;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

    let latestSearch = '';
    const LocationObserver: React.FC = () => {
      const loc = useLocation();
      latestSearch = loc.search;
      return null;
    };

    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            { initialEntries: ['/site-assembly'] },
            React.createElement(LocationObserver),
            React.createElement(SiteAssemblyCalculatorPage)
          )
        );
      });

      assert.ok(latestSearch.includes('erven=SR1%3A550%2CSR1%3A550') || latestSearch.includes('erven=SR1:550,SR1:550'));

      // Click "Add Erf" twice to reach 4 erven
      const findAddButton = () =>
        (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
          (b.textContent || '').includes('Add Erf')
        );

      const addBtn1 = findAddButton();
      assert.ok(addBtn1, 'Add Erf button must render');
      assert.equal(addBtn1.disabled, false);

      await act(async () => {
        addBtn1.click();
      });
      assert.ok((container.textContent || '').includes('3 of 4'));

      const addBtn2 = findAddButton();
      assert.ok(addBtn2);
      await act(async () => {
        addBtn2.click();
      });
      assert.ok((container.textContent || '').includes('4 of 4'));
      assert.equal(findAddButton()?.disabled, true, 'Add Erf must disable at 4 erven');

      // Remove Erf 4 -> back to 3 erven
      const removeBtn = container.querySelector('button[aria-label="Remove Erf 4"]') as HTMLButtonElement | null;
      assert.ok(removeBtn, 'Remove Erf 4 button must render');
      await act(async () => {
        removeBtn.click();
      });
      assert.ok((container.textContent || '').includes('3 of 4'));
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.window.close();
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    }
  });
});
