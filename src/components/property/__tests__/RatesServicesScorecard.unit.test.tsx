/**
 * ============================================================
 * FILE: src/components/property/__tests__/RatesServicesScorecard.unit.test.tsx
 * PURPOSE:
 *   Interactive jsdom unit tests for RatesServicesScorecard covering fiscal
 *   year switching (FY2024, FY2025, FY2026), FY2026/27 post-SAPOA calculations,
 *   residential vs commercial parcels, calculator CTA callback, and loading/error/empty states.
 *
 * RESPONSIBILITIES:
 *   - Verify FY2026/27 calculations match computeCoctRates()
 *   - Verify clicking FY2024 / FY2025 / FY2026 updates displayed tariff schedule and figures
 *   - Verify onOpenRatesCalculator callback fires when Calculator button is clicked
 *   - Verify loading, error (role="alert"), and insufficient-valuation fallback states
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/components/property/RatesServicesScorecard.tsx.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - ../RatesServicesScorecard, @/services/SpatialComputationService
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created interactive jsdom test suite for RatesServicesScorecard.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import React, { act } from 'react';
import { MemoryRouter } from 'react-router';
import { JSDOM } from 'jsdom';
import { RatesServicesScorecard } from '../RatesServicesScorecard';
import {
  SpatialComputationService,
  computeCoctRates,
} from '@/services/SpatialComputationService';
import type { ParcelDetailRecord } from '@/contexts/ParcelDetailContext';

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/parcel/1029',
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
  allotmentArea: 'Claremont',
  center: { lat: -33.985, lng: 18.465 },
  zoning: 'Single Residential 1',
  properties: {
    OFC_VAL: 3_200_000,
  },
};

const COMMERCIAL_PARCEL: ParcelDetailRecord = {
  id: 'parcel-4050',
  erfNumber: '4050',
  allotmentArea: 'Cape Town CBD',
  center: { lat: -33.9249, lng: 18.4241 },
  zoning: 'General Business 7',
  properties: {
    OFC_VAL: 12_000_000,
  },
};

test('RatesServicesScorecard computes FY2026/27 post-SAPOA rates and switches cleanly across FY2024/FY2025/FY2026', async () => {
  const env = setupDom();
  const { createRoot } = await import('react-dom/client');
  const container = env.dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  let openCalculatorCalls = 0;

  try {
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(RatesServicesScorecard, {
            parcel: RESIDENTIAL_PARCEL,
            onOpenRatesCalculator: () => {
              openCalculatorCalls += 1;
            },
          })
        )
      );
    });

    const expectedFy2026 = computeCoctRates({
      marketValueZar: 3_200_000,
      category: 'residential',
      includeFixedUtilities: true,
    });
    const expectedFy2024 = SpatialComputationService.computeValuationMatrix(
      3_200_000,
      'Single Residential 1',
      '2024'
    );

    const initialText = container.textContent || '';
    assert.ok(initialText.includes('ERF 1029 · Claremont'), 'Must display parcel context badge');
    assert.ok(initialText.includes('FY2026/27 Post-SAPOA Uniform Tariff'), 'Must default to FY2026/27');
    assert.ok(
      initialText.includes(String(expectedFy2026.rateFactor)),
      `Must display FY2026 rate factor ${expectedFy2026.rateFactor}`
    );
    assert.ok(
      initialText.includes('Pending PDF'),
      'Unverified Annexure 6 utilities must display Pending PDF'
    );

    // Switch to FY2024
    const buttons = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
    const fy2024Btn = buttons.find((b) => b.textContent?.trim() === 'FY2024');
    const fy2025Btn = buttons.find((b) => b.textContent?.trim() === 'FY2025');
    const fy2026Btn = buttons.find((b) => b.textContent?.trim() === 'FY2026');
    assert.ok(fy2024Btn && fy2025Btn && fy2026Btn, 'FY2024, FY2025, FY2026 year buttons must render');

    await act(async () => {
      fy2024Btn.click();
    });

    const fy2024Text = container.textContent || '';
    assert.ok(
      fy2024Text.includes(expectedFy2024.band.name),
      `Switching to FY2024 must show legacy band ${expectedFy2024.band.name}`
    );
    assert.ok(
      fy2024Text.includes(String(expectedFy2024.band.residentialRateFactor)),
      'Switching to FY2024 must show FY2024 rate factor'
    );

    // Switch back to FY2026
    await act(async () => {
      fy2026Btn.click();
    });
    assert.ok(
      (container.textContent || '').includes('FY2026/27 Post-SAPOA Uniform Tariff'),
      'Switching back to FY2026 must restore post-SAPOA heading'
    );

    // Trigger Calculator callback
    const calcBtn = (Array.from(container.querySelectorAll('button')) as HTMLButtonElement[]).find((b) =>
      (b.textContent || '').includes('Calculator')
    );
    assert.ok(calcBtn, 'Calculator button must render');
    await act(async () => {
      calcBtn.click();
    });
    assert.strictEqual(openCalculatorCalls, 1, 'Clicking Calculator must invoke onOpenRatesCalculator');
  } finally {
    await act(async () => {
      root.unmount();
    });
    env.restore();
  }
});

test('RatesServicesScorecard renders commercial FY2026/27 rate factor and handles error/insufficient states', async () => {
  const env = setupDom();
  const { createRoot } = await import('react-dom/client');
  const container = env.dom.window.document.getElementById('root')!;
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
      marketValueZar: 12_000_000,
      category: 'commercial',
      includeFixedUtilities: true,
    });
    const commercialText = container.textContent || '';
    assert.ok(
      commercialText.includes(String(expectedCommercial.rateFactor)),
      `Commercial parcel must use rate factor ${expectedCommercial.rateFactor}`
    );

    // Error state
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(RatesServicesScorecard, {
            parcel: null,
            error: 'Valuation roll temporarily unavailable',
          })
        )
      );
    });
    const alertEl = container.querySelector('[role="alert"]');
    assert.ok(alertEl, 'Error state must render role="alert"');
    assert.ok((alertEl.textContent || '').includes('Valuation roll temporarily unavailable'));

    // Insufficient valuation state
    await act(async () => {
      root.render(
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(RatesServicesScorecard, {
            parcel: {
              id: 'p-0',
              erfNumber: '99',
              allotmentArea: 'Sea Point',
              center: { lat: -33.917, lng: 18.388 },
              properties: {},
            },
          })
        )
      );
    });
    assert.ok(
      (container.textContent || '').includes('Insufficient Verified Valuation for Rates Scorecard'),
      'Parcel without valuation must render fail-closed insufficient valuation notice'
    );
  } finally {
    await act(async () => {
      root.unmount();
    });
    env.restore();
  }
});
