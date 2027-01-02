/**
 * ============================================================
 * FILE: src/pages/__tests__/PbsaScreenerPage.unit.test.ts
 * PURPOSE:
 *   Unit & SSR contract tests for the public PBSA student housing
 *   screener (/pbsa-screener): route registration, fail-closed
 *   compliance & yield rendering, URL-over-storage scenario restore,
 *   indicative PDF generation, checkout modal prefill, Pro/Team
 *   PLAN_CATALOG upsell, mandatory verbatim disclaimers, and bundle
 *   hygiene (zero @turf/* or maplibre-gl imports).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { PbsaScreenerPage } from '../PbsaScreenerPage';
import { PUBLIC_TOOL_ROUTE_TABLE } from '@/config/appRouteTable';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import {
  evaluatePbsaCompliance,
  PBSA_STATUTORY_SAFE_HARBOR_NOTICE,
} from '@/services/permitwise/PbsaComplianceService';
import {
  calculatePbsaBedYield,
  PBSA_NSFAS_DISCLAIMER,
} from '@/services/pbsaYieldService';
import { buildPbsaScreenerPdf } from '@/services/proformaExportService';

const REPO_ROOT = process.cwd();

describe('PbsaScreenerPage — route registration, SSR contract, PDF export & bundle hygiene', () => {
  it('registers /pbsa-screener under AppRouteShell in src/App.tsx and in PUBLIC_TOOL_ROUTE_TABLE', () => {
    const appSource = fs.readFileSync(path.join(REPO_ROOT, 'src/App.tsx'), 'utf8');
    assert.ok(
      appSource.includes("import('@/pages/PbsaScreenerPage')"),
      'src/App.tsx must lazy-load PbsaScreenerPage'
    );
    assert.ok(
      appSource.includes('<Route path="/pbsa-screener" element={<PbsaScreenerPage />} />'),
      'src/App.tsx must mount /pbsa-screener'
    );

    const tableEntry = PUBLIC_TOOL_ROUTE_TABLE.find((entry) => entry.fullPath === '/pbsa-screener');
    assert.ok(tableEntry, 'PUBLIC_TOOL_ROUTE_TABLE must include /pbsa-screener');
    assert.strictEqual(tableEntry.guard, 'public');
    assert.strictEqual(tableEntry.disposition, 'nav');
  });

  it('renders fail-closed compliance, fail-closed yield, DOSSIER_TIERS, PLAN_CATALOG, and verbatim disclaimers while signed out', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: ['/pbsa-screener'] },
        React.createElement(PbsaScreenerPage)
      )
    );

    assert.ok(html.includes('Cape Town PBSA Student Housing'));
    assert.ok(html.includes('Look Up a Cape Town Parcel by Street Address or Erf'));
    assert.ok(html.includes('Zoning Required'));
    assert.ok(
      html.includes(
        'Enter bed count, monthly rent per bed, academic months, and operating expense ratio'
      )
    );
    assert.ok(html.includes('Download Summary PDF'));
    assert.ok(html.includes('Copy Share Link'));
    assert.ok(html.includes(`R${DOSSIER_TIERS.TIER_2_FEASIBILITY.priceZar}`));
    assert.ok(html.includes(DOSSIER_TIERS.TIER_2_FEASIBILITY.shortLabel));
    assert.ok(html.includes(`R${PLAN_CATALOG.pro.monthlyPriceZar}/mo`));
    assert.ok(html.includes(`R${PLAN_CATALOG.team.monthlyPriceZar}/mo`));
    assert.ok(html.includes(PBSA_STATUTORY_SAFE_HARBOR_NOTICE));
    assert.ok(html.includes(PBSA_NSFAS_DISCLAIMER));
    assert.ok(html.includes(getPopiaWarrantyNotice()));
  });

  it('restores complete PBSA compliance and NSFAS yield scenario from URL query parameters', () => {
    const url =
      '/pbsa-screener?erf=456&suburb=Rondebosch&sg26=C01600000000045600000&zone=GR5&val=12000000&beds=40&rent=5200&months=10&opex=30&parking=PT1&use=Boarding+house&nsfas=50000';
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        { initialEntries: [url] },
        React.createElement(PbsaScreenerPage)
      )
    );

    assert.ok(html.includes('Primary Right'), 'GR5 Boarding house must resolve to Primary Right');
    assert.ok(html.includes('Boarding house'));
    assert.ok(html.includes('PT1'));
    assert.ok(html.includes('Residential Rates Case'));
    assert.ok(html.includes('Commercial Rates Case'));
    assert.ok(html.includes('Cap-Rate Sensitivity'));
    assert.ok(
      !html.includes('Not configured'),
      'Configured NSFAS annual cap from URL should display variance instead of Not configured'
    );
  });

  it('builds a valid indicative PBSA summary PDF with compliance, rates shock, and disclaimers', async () => {
    const compliance = evaluatePbsaCompliance({
      zoningCode: 'GR5',
      bedsOrHabitableRooms: 40,
      requestedUse: 'Boarding house',
      parkingZone: 'PT1',
    });
    const yieldResult = calculatePbsaBedYield({
      marketValueZar: 12_000_000,
      bedCount: 40,
      monthlyRentPerBedZar: 5200,
      academicMonths: 10,
      operatingExpenseRatioPct: 30,
      nsfasAnnualCapZar: 50_000,
    });

    const bytes = await buildPbsaScreenerPdf({
      compliance,
      yieldResult,
      erfNumber: '456',
      suburb: 'Rondebosch',
      sg26: 'C01600000000045600000',
      valuationZar: 12_000_000,
      parkingZone: 'PT1',
      requestedUse: 'Boarding house',
      campusesWithin15Min: [
        {
          id: 'campus_uct_upper',
          institution: 'UCT',
          campusName: 'UCT Upper Campus (Rondebosch)',
          municipality: 'City of Cape Town',
          walkBandMinutes: 10,
        },
      ],
      campusCatchmentStatus: 'available',
      popiaNotice: getPopiaWarrantyNotice(),
      generatedAt: '2027-01-01T10:00:00.000Z',
    });

    assert.ok(bytes instanceof Uint8Array);
    assert.ok(bytes.length > 1000, 'Generated PDF must be non-empty');
    const header = new TextDecoder().decode(bytes.slice(0, 5));
    assert.strictEqual(header, '%PDF-');
  });

  it('enforces bundle hygiene: zero @turf/* or maplibre-gl imports, lazy checkout & PDF, no window.print()', () => {
    const source = fs.readFileSync(
      path.join(REPO_ROOT, 'src/pages/PbsaScreenerPage.tsx'),
      'utf8'
    );
    assert.ok(
      !/(?:from\s+|import\s*\(\s*)['"]@turf\//.test(source),
      'PbsaScreenerPage must not import @turf/*'
    );
    assert.ok(
      !/(?:from\s+|import\s*\(\s*)['"]maplibre-gl/.test(source),
      'PbsaScreenerPage must not import maplibre-gl'
    );
    assert.ok(!source.includes('window.print'), 'PbsaScreenerPage must not use window.print()');
    assert.ok(
      source.includes("import('@/components/commercial/CommercialSnapshotCheckoutModal')"),
      'CommercialSnapshotCheckoutModal must be lazy-loaded'
    );
    assert.ok(
      source.includes("import('@/services/proformaExportService')"),
      'proformaExportService must be lazy-loaded'
    );
    assert.ok(
      source.includes('initialProfile="TIER_2_FEASIBILITY"'),
      'Checkout modal must pre-select TIER_2_FEASIBILITY'
    );
    assert.ok(
      source.includes("vertical: 'pbsa'"),
      'Checkout modal metadata must include vertical: pbsa'
    );
  });
});
