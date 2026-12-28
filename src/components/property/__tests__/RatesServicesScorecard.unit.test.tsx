/**
 * ============================================================
 * FILE: src/components/property/__tests__/RatesServicesScorecard.unit.test.tsx
 * PURPOSE:
 *   Interactive jsdom regression tests for RatesServicesScorecard covering
 *   fiscal year switching (FY2026, FY2025, FY2024), residential and commercial
 *   rates calculation accuracy, gated utility status, calculator callback,
 *   error state, and insufficient valuation handling.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { RatesServicesScorecard } from '@/components/property/RatesServicesScorecard';
import {
  SpatialComputationService,
  computeCoctRates,
} from '@/services/SpatialComputationService';
import type { ParcelDetailRecord } from '@/contexts/ParcelDetailContext';

function installScorecardDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    restore() {
      (globalThis as Record<string, unknown>).window = prevWindow;
      (globalThis as Record<string, unknown>).document = prevDocument;
      (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
      dom.window.close();
    },
  };
}

const RESIDENTIAL_PARCEL: ParcelDetailRecord = {
  id: 'parcel-1029',
  erfNumber: '1029',
  allotmentArea: 'Camps Bay',
  suburb: 'Camps Bay',
  zoning: 'Single Residential 1',
  center: { lat: -33.9511, lng: 18.3775 },
  properties: {
    OFC_VAL: 2_500_000,
  },
};

const COMMERCIAL_PARCEL: ParcelDetailRecord = {
  id: 'parcel-4099',
  erfNumber: '4099',
  allotmentArea: 'Cape Town CBD',
  suburb: 'Cape Town CBD',
  zoning: 'GB1 General Business',
  center: { lat: -33.9249, lng: 18.4241 },
  properties: {
    OFC_VAL: 5_000_000,
  },
};

function matchesZarAmount(text: string, amount: number): boolean {
  const rounded = Math.round(amount);
  const candidates = [
    String(rounded),
    rounded.toLocaleString('en-US'),
    rounded.toLocaleString('en-ZA'),
  ];
  return candidates.some((c) => text.includes(c));
}

describe('RatesServicesScorecard interactive regression suite', () => {
  it('switches between FY2026, FY2025, and FY2024 with accurate residential rates and triggers calculator callback', async () => {
    const env = installScorecardDom();
    const { createRoot } = await import('react-dom/client');
    const container = env.dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    let openedCalculator = 0;

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(RatesServicesScorecard, {
              parcel: RESIDENTIAL_PARCEL,
              onOpenRatesCalculator: () => {
                openedCalculator += 1;
              },
            })
          )
        );
      });

      const fy2026Expected = computeCoctRates({
        marketValueZar: 2_500_000,
        category: 'residential',
        includeFixedUtilities: true,
      });

      const fy2026Text = container.textContent || '';
      assert.ok(fy2026Text.includes('ERF 1029 · Camps Bay'), 'Parcel header must display ERF and suburb');
      assert.ok(fy2026Text.includes('FY2026/27 Post-SAPOA Uniform Tariff'), 'Default year must be FY2026');
      assert.ok(
        matchesZarAmount(fy2026Text, fy2026Expected.monthlyRatesZar),
        `FY2026 monthly rates (${fy2026Expected.monthlyRatesZar}) must display`
      );
      assert.ok(fy2026Text.includes('Pending PDF'), 'Unverified utilities must display Pending PDF');

      const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
      const fy2025Btn = buttons.find((b) => b.textContent?.trim() === 'FY2025');
      const fy2024Btn = buttons.find((b) => b.textContent?.trim() === 'FY2024');
      assert.ok(fy2025Btn && fy2024Btn, 'Year buttons FY2025 and FY2024 must render');

      // Switch to FY2025
      await act(async () => {
        fy2025Btn.click();
      });
      const fy2025Expected = SpatialComputationService.computeValuationMatrix(
        2_500_000,
        'Single Residential 1',
        '2025'
      );
      const fy2025Text = container.textContent || '';
      assert.ok(fy2025Text.includes(fy2025Expected.band.name), 'FY2025 band name must display');
      assert.ok(
        matchesZarAmount(fy2025Text, fy2025Expected.monthlyPropertyRatesZar),
        `FY2025 monthly rates (${fy2025Expected.monthlyPropertyRatesZar}) must display`
      );

      // Switch to FY2024
      await act(async () => {
        fy2024Btn.click();
      });
      const fy2024Expected = SpatialComputationService.computeValuationMatrix(
        2_500_000,
        'Single Residential 1',
        '2024'
      );
      const fy2024Text = container.textContent || '';
      assert.ok(fy2024Text.includes(fy2024Expected.band.name), 'FY2024 band name must display');
      assert.ok(
        matchesZarAmount(fy2024Text, fy2024Expected.monthlyPropertyRatesZar),
        `FY2024 monthly rates (${fy2024Expected.monthlyPropertyRatesZar}) must display`
      );

      // Trigger calculator callback
      const calcBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
        (b.textContent || '').includes('Calculator')
      );
      assert.ok(calcBtn, 'Calculator button must render');
      await act(async () => {
        calcBtn.click();
      });
      assert.strictEqual(openedCalculator, 1, 'Clicking Calculator must invoke onOpenRatesCalculator');
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.restore();
    }
  });

  it('computes commercial FY2026/27 rates accurately and handles error and missing-valuation states', async () => {
    const env = installScorecardDom();
    const { createRoot } = await import('react-dom/client');
    const container = env.dom.window.document.getElementById('app')!;
    const root = createRoot(container);

    try {
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(RatesServicesScorecard, { parcel: COMMERCIAL_PARCEL })
          )
        );
      });

      const expectedCommercial = computeCoctRates({
        marketValueZar: 5_000_000,
        category: 'commercial',
        includeFixedUtilities: true,
      });
      const commText = container.textContent || '';
      assert.ok(commText.includes('ERF 4099 · Cape Town CBD'));
      assert.ok(
        matchesZarAmount(commText, expectedCommercial.monthlyRatesZar),
        `Commercial monthly rates (${expectedCommercial.monthlyRatesZar}) must display`
      );
      assert.ok(commText.includes('0.01691'), 'Commercial rate factor must display');

      // Error state
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(RatesServicesScorecard, {
              parcel: COMMERCIAL_PARCEL,
              error: 'Municipal valuation feed unavailable',
            })
          )
        );
      });
      const alertEl = container.querySelector('[role="alert"]');
      assert.ok(alertEl, 'Error state must render role="alert"');
      assert.ok((alertEl.textContent || '').includes('Municipal valuation feed unavailable'));

      // Insufficient valuation state
      await act(async () => {
        root.render(
          React.createElement(
            MemoryRouter,
            null,
            React.createElement(RatesServicesScorecard, {
              parcel: { ...RESIDENTIAL_PARCEL, properties: { OFC_VAL: 0 } },
            })
          )
        );
      });
      assert.ok(
        (container.textContent || '').includes('Insufficient Verified Valuation for Rates Scorecard'),
        'Zero valuation must fail closed with insufficient valuation notice'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
      env.restore();
    }
  });
});
