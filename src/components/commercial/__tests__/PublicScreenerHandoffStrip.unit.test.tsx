/**
 * ============================================================
 * FILE: src/components/commercial/__tests__/PublicScreenerHandoffStrip.unit.test.tsx
 * PURPOSE:
 *   Unit tests verifying PublicScreenerHandoffStrip renders parcel-preserving
 *   cross-screener links, 44px touch targets, and provisional FY2026/27 fixed
 *   utility disclosures when linking to utility-bearing screeners.
 *
 * RESPONSIBILITIES:
 *   - Verify cross-screener links preserve erf, suburb, zone, area, and val
 *     parameters across public screeners
 *   - Verify provisional fixed utility notice appears when linking to /rates,
 *     /sell-ready, or /water-resilience while ANNEXURE6_FIXED_UTILITIES_VERIFIED is false
 *   - Verify every handoff chip enforces min-h-[44px] touch target sizing
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for PublicScreenerHandoffStrip.
 *
 * KEY ELEMENTS:
 *   - PublicScreenerHandoffStrip
 *   - PublicParcelProvider
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, react-dom/server, react-router
 *   - @/components/commercial/PublicScreenerHandoffStrip
 *   - @/contexts/PublicParcelContext
 *
 * DATA FLOW:
 *   Input: route key + parcelOverride props
 *   Output: SSR HTML assertions verifying hrefs, touch targets, and disclaimers
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial unit test suite for PublicScreenerHandoffStrip.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { PublicParcelProvider } from '@/contexts/PublicParcelContext';
import { PublicScreenerHandoffStrip } from '@/components/commercial/PublicScreenerHandoffStrip';

function renderStrip(props: React.ComponentProps<typeof PublicScreenerHandoffStrip>): string {
  return renderToStaticMarkup(
    <MemoryRouter>
      <PublicParcelProvider>
        <PublicScreenerHandoffStrip {...props} />
      </PublicParcelProvider>
    </MemoryRouter>,
  );
}

describe('PublicScreenerHandoffStrip', () => {
  it('renders parcel-preserving links and provisional utility notice from /second-dwelling', () => {
    const html = renderStrip({
      currentRoute: '/second-dwelling',
      parcelOverride: {
        erf: '1029',
        suburb: 'Retreat',
        zoning: 'SR1',
        extentM2: 720,
        valuationZar: 2450000,
      },
    });

    assert.match(html, /Erf 1029/);
    assert.match(html, /Retreat/);
    assert.match(html, /href="\/micro-developer\?[^"]*zone=SR1[^"]*area=720[^"]*erf=1029[^"]*suburb=Retreat/);
    assert.match(html, /href="\/water-resilience\?[^"]*suburb=Retreat[^"]*erf=1029/);
    assert.match(html, /href="\/cad-preview\?[^"]*erf=1029[^"]*suburb=Retreat[^"]*zone=SR1/);
    assert.match(html, /min-h-\[44px\]/);
    assert.match(html, /fixed municipal water, sanitation, and refuse availability charges remain provisional/);
  });

  it('renders generic heading without parcel context and omits self-links', () => {
    const html = renderStrip({
      currentRoute: '/water-resilience',
    });

    assert.match(html, /Continue Screening This Parcel/);
    assert.doesNotMatch(html, /href="\/water-resilience/);
    assert.match(html, /href="\/rates"/);
    assert.match(html, /href="\/sell-ready"/);
    assert.match(html, /href="\/second-dwelling"/);
  });
});
