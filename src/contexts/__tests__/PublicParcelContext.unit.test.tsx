/**
 * ============================================================
 * FILE: src/contexts/__tests__/PublicParcelContext.unit.test.tsx
 * PURPOSE:
 *   Unit tests for PublicParcelContext: non-PII sessionStorage persistence,
 *   strict URL-over-storage precedence, SSR safety, clearParcel reset, and
 *   context-aware cross-tool link builders.
 *
 * RESPONSIBILITIES:
 *   - Verify resolveInitialPublicParcel enforces strict URL-over-storage precedence
 *   - Verify PublicParcelProvider hydrates from sessionStorage when URL has no parcel params
 *   - Verify setParcel, replaceParcel, and clearParcel update memory and sessionStorage
 *   - Verify createPublicParcelLinkBuilders carries active erf, suburb, sg26, and valuationZar
 *   - Verify SSR renderToStaticMarkup does not throw when window/sessionStorage are absent
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite run by `npm run test:discover` and `npm run gates`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { JSDOM } from 'jsdom';
import {
  PUBLIC_PARCEL_STORAGE_KEY,
  PublicParcelProvider,
  createPublicParcelLinkBuilders,
  readStoredPublicParcel,
  resolveInitialPublicParcel,
  usePublicParcel,
  writeStoredPublicParcel,
  type PublicParcelContextValue,
} from '@/contexts/PublicParcelContext';

function setupJsdom(url = 'http://localhost/second-dwelling') {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', { url });
  const g = globalThis as Record<string, unknown>;
  const saved = {
    window: g.window,
    document: g.document,
    sessionStorage: g.sessionStorage,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.sessionStorage = dom.window.sessionStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  const restore = () => {
    g.window = saved.window;
    g.document = saved.document;
    g.sessionStorage = saved.sessionStorage;
    g.IS_REACT_ACT_ENVIRONMENT = saved.IS_REACT_ACT_ENVIRONMENT;
    dom.window.close();
  };

  return { dom, restore };
}

describe('PublicParcelContext', () => {
  it('enforces strict URL-over-storage precedence in resolveInitialPublicParcel', () => {
    const stored = {
      erf: '1029',
      suburb: 'Retreat',
      sg26: 'C01600070000102900000',
      zoning: 'SR1',
      extentM2: 720,
      valuationZar: 4_500_000,
    };

    // 1. When URL carries NO parcel parameters, hydrate from stored context
    const fromStorage = resolveInitialPublicParcel({}, stored);
    assert.deepStrictEqual(fromStorage.parcel, stored);
    assert.strictEqual(fromStorage.usedUrlOverride, false);
    assert.strictEqual(fromStorage.hasExplicitParcelIdentityInUrl, false);

    // 2. When URL carries parcel parameters (e.g., erf + suburb), URL wins and does NOT leak
    //    conflicting sg26/zoning/extentM2 from a different stored parcel
    const fromUrlOverride = resolveInitialPublicParcel(
      { erf: '9999', suburb: 'Sea Point' },
      stored
    );
    assert.strictEqual(fromUrlOverride.usedUrlOverride, true);
    assert.strictEqual(fromUrlOverride.hasExplicitParcelIdentityInUrl, true);
    assert.strictEqual(fromUrlOverride.parcel.erf, '9999');
    assert.strictEqual(fromUrlOverride.parcel.suburb, 'Sea Point');
    assert.strictEqual(fromUrlOverride.parcel.sg26, null);
    assert.strictEqual(fromUrlOverride.parcel.zoning, null);
    assert.strictEqual(fromUrlOverride.parcel.extentM2, null);
    assert.strictEqual(fromUrlOverride.parcel.valuationZar, null);

    // 3. When URL specifies zone=GB1, it overrides stored SR1 without fabricating SR1
    const fromUrlZone = resolveInitialPublicParcel({ zoning: 'GB1', extentM2: 800 }, stored);
    assert.strictEqual(fromUrlZone.usedUrlOverride, true);
    assert.strictEqual(fromUrlZone.parcel.zoning, 'GB1');
    assert.strictEqual(fromUrlZone.parcel.extentM2, 800);
  });

  it('builds context-aware links for /rates, /str-screener, /second-dwelling, and /app/map', () => {
    const builders = createPublicParcelLinkBuilders({
      erf: '1029',
      suburb: 'Retreat',
      sg26: 'C01600070000102900000',
      zoning: 'SR1',
      extentM2: 720,
      valuationZar: 5_200_000,
    });

    const ratesHref = builders.buildRatesLink();
    assert.ok(ratesHref.startsWith('/rates?'));
    assert.ok(ratesHref.includes('val=5200000'));
    assert.ok(ratesHref.includes('erf=1029'));
    assert.ok(ratesHref.includes('suburb=Retreat'));
    assert.ok(ratesHref.includes('sg26=C01600070000102900000'));

    const strHref = builders.buildStrScreenerLink();
    assert.ok(strHref.startsWith('/str-screener?'));
    assert.ok(strHref.includes('val=5200000'));
    assert.ok(strHref.includes('zone=SR1'));
    assert.ok(strHref.includes('erf=1029'));
    assert.ok(strHref.includes('suburb=Retreat'));
    assert.ok(strHref.includes('sg26=C01600070000102900000'));

    const sdHref = builders.buildSecondDwellingLink();
    assert.ok(sdHref.startsWith('/second-dwelling?'));
    assert.ok(sdHref.includes('zone=SR1'));
    assert.ok(sdHref.includes('area=720'));
    assert.ok(sdHref.includes('erf=1029'));
    assert.ok(sdHref.includes('suburb=Retreat'));
    assert.ok(sdHref.includes('sg26=C01600070000102900000'));

    const mapPlanningHref = builders.buildMapLink({ tab: 'planning' });
    assert.ok(mapPlanningHref.startsWith('/app/map?'));
    assert.ok(mapPlanningHref.includes('erf=1029'));
    assert.ok(mapPlanningHref.includes('allotmentArea=Retreat'));
    assert.ok(!mapPlanningHref.includes('suburb='));
    assert.ok(mapPlanningHref.includes('sg26=C01600070000102900000'));
    assert.ok(mapPlanningHref.includes('tab=planning'));

    // Explicit overrides take precedence
    const overriddenRates = builders.buildRatesLink({ val: 6_500_000 });
    assert.ok(overriddenRates.includes('val=6500000'));
    assert.ok(overriddenRates.includes('erf=1029'));

    // Canonical link builders for the 6 newly connected public screeners
    const waterHref = builders.buildWaterResilienceLink();
    assert.ok(waterHref.startsWith('/water-resilience?'));
    assert.ok(waterHref.includes('erf=1029'));
    assert.ok(waterHref.includes('suburb=Retreat'));

    const semigrationHref = builders.buildSemigrationScreenerLink();
    assert.ok(semigrationHref.startsWith('/semigration-screener?'));
    assert.ok(semigrationHref.includes('erf=1029'));
    assert.ok(semigrationHref.includes('suburb=Retreat'));

    const inclusionaryHref = builders.buildInclusionaryScreenerLink();
    assert.ok(inclusionaryHref.startsWith('/inclusionary-housing?'));
    assert.ok(inclusionaryHref.includes('erf=1029'));
    assert.ok(inclusionaryHref.includes('suburb=Retreat'));
    assert.ok(inclusionaryHref.includes('zone=SR1'));
    assert.ok(inclusionaryHref.includes('area=720'));

    const microDevHref = builders.buildMicroDeveloperLink();
    assert.ok(microDevHref.startsWith('/micro-developer?'));
    assert.ok(microDevHref.includes('erf=1029'));
    assert.ok(microDevHref.includes('suburb=Retreat'));
    assert.ok(microDevHref.includes('sg26=C01600070000102900000'));
    assert.ok(microDevHref.includes('zone=SR1'));
    assert.ok(microDevHref.includes('area=720'));

    const liquorHref = builders.buildLiquorScreenerLink();
    assert.ok(liquorHref.startsWith('/liquor-screener?'));
    assert.ok(liquorHref.includes('erf=1029'));
    assert.ok(liquorHref.includes('suburb=Retreat'));
    assert.ok(liquorHref.includes('zone=SR1'));

    const gridHref = builders.buildGridCapacityScreenerLink();
    assert.ok(gridHref.startsWith('/grid-capacity?'));
    assert.ok(gridHref.includes('erf=1029'));
    assert.ok(gridHref.includes('suburb=Retreat'));
    assert.ok(gridHref.includes('sg26=C01600070000102900000'));

    // Empty parcel state returns bare paths
    const emptyBuilders = createPublicParcelLinkBuilders({
      erf: null,
      suburb: null,
      sg26: null,
      zoning: null,
      extentM2: null,
      valuationZar: null,
    });
    assert.strictEqual(emptyBuilders.buildWaterResilienceLink(), '/water-resilience');
    assert.strictEqual(emptyBuilders.buildSemigrationScreenerLink(), '/semigration-screener');
    assert.strictEqual(emptyBuilders.buildInclusionaryScreenerLink(), '/inclusionary-housing');
    assert.strictEqual(emptyBuilders.buildMicroDeveloperLink(), '/micro-developer');
    assert.strictEqual(emptyBuilders.buildLiquorScreenerLink(), '/liquor-screener');
    assert.strictEqual(emptyBuilders.buildGridCapacityScreenerLink(), '/grid-capacity');
  });

  it('renders safely via SSR without window or sessionStorage', () => {
    const Reader: React.FC = () => {
      const ctx = usePublicParcel();
      return React.createElement('div', null, ctx.buildMapLink({ tab: 'planning' }));
    };

    const html = renderToStaticMarkup(
      React.createElement(PublicParcelProvider, null, React.createElement(Reader))
    );
    assert.ok(html.includes('/app/map?tab=planning'));
  });

  it('persists only non-PII parcel fields in sessionStorage and clears on clearParcel', async () => {
    const { dom, restore } = setupJsdom();
    const { createRoot } = await import('react-dom/client');
    const container = dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    let capturedCtx: PublicParcelContextValue | null = null;
    const Harness: React.FC = () => {
      capturedCtx = usePublicParcel();
      return React.createElement('div', null, capturedCtx.parcel.erf ?? 'none');
    };

    try {
      // Seed sessionStorage before mount
      writeStoredPublicParcel({
        erf: '4567',
        suburb: 'Sea Point',
        sg26: 'C01600070000456700000',
        zoning: 'GR4',
        extentM2: 650,
        valuationZar: 7_000_000,
      });

      await act(async () => {
        root.render(
          React.createElement(PublicParcelProvider, null, React.createElement(Harness))
        );
      });

      assert.strictEqual(capturedCtx?.parcel.erf, '4567');
      assert.strictEqual(capturedCtx?.parcel.suburb, 'Sea Point');
      assert.strictEqual(capturedCtx?.parcel.sg26, 'C01600070000456700000');
      assert.strictEqual(capturedCtx?.hasActiveParcel, true);

      // Update parcel via setParcel and verify sessionStorage contains only non-PII keys
      await act(async () => {
        capturedCtx?.setParcel({ valuationZar: 8_250_000 });
      });

      const raw = dom.window.sessionStorage.getItem(PUBLIC_PARCEL_STORAGE_KEY);
      assert.ok(raw, 'sessionStorage must persist active parcel');
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      assert.deepStrictEqual(Object.keys(parsed).sort(), [
        'erf',
        'extentM2',
        'sg26',
        'suburb',
        'valuationZar',
        'zoning',
      ]);
      assert.strictEqual(parsed.valuationZar, 8_250_000);
      assert.strictEqual(parsed.erf, '4567');

      // clearParcel resets state and removes sessionStorage entry
      await act(async () => {
        capturedCtx?.clearParcel();
      });

      assert.strictEqual(capturedCtx?.hasActiveParcel, false);
      assert.strictEqual(capturedCtx?.parcel.erf, null);
      assert.strictEqual(dom.window.sessionStorage.getItem(PUBLIC_PARCEL_STORAGE_KEY), null);
      assert.strictEqual(readStoredPublicParcel().erf, null);
    } finally {
      await act(async () => {
        root.unmount();
      });
      restore();
    }
  });
});
