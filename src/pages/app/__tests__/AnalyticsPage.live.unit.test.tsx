/**
 * ============================================================
 * FILE: src/pages/app/__tests__/AnalyticsPage.live.unit.test.tsx
 * PURPOSE:
 *   Regression tests verifying AnalyticsPage.tsx has eliminated all
 *   static regional seed data, fake Python terminal simulations,
 *   synthetic parcel IDs, and auto-running BigQuery simulator calls,
 *   while preserving lazy Turf boundaries and CoCT provenance.
 *
 * RESPONSIBILITIES:
 *   - Assert zero REGIONAL_MARKET_DATA, runTerminalSimulation, ERF-104, ERF_202,
 *     ERF-705, or fake CSV claims in AnalyticsPage.tsx
 *   - Assert AnalyticsPage.tsx lazy-loads SpatialQueryWorkbench and has no static @turf/* imports
 *   - Assert SSR render displays live GV2025 KPIs, comparison cards, SuburbTermsOfUseBanner,
 *     CoCT attribution footer, and clean 503/502 degradation states
 *
 * ARCHITECTURE ROLE:
 *   Page contract regression test executed by test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - react, react-dom/server
 *   - @/pages/app/AnalyticsPage, @/contexts/ProfileContext
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AnalyticsPage } from '@/pages/app/AnalyticsPage';
import { ProfileContext } from '@/contexts/useProfile';
import type { SuburbListItem, SuburbSummaryResponse } from '@/types/suburb';

const ANALYTICS_PAGE_PATH = path.resolve(process.cwd(), 'src/pages/app/AnalyticsPage.tsx');

const mockProfileContext = {
  profile: {
    uid: 'test-user',
    email: 'analyst@capewise.test',
    displayName: 'Test Analyst',
    role: 'TENANT_ADMIN' as const,
    tenantId: 'tenant-demo',
  },
  isLoading: false,
  error: null,
  refreshProfile: async () => {},
} as unknown as React.ContextType<typeof ProfileContext>;

const LIVE_SUBURBS: SuburbListItem[] = [
  {
    suburb: 'Sea Point',
    medianValueZar: 3400000,
    zarPerSqm: 28500,
    propertyCount: 1800,
    valueChangePct: 13.3,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  },
  {
    suburb: 'Claremont',
    medianValueZar: 4100000,
    zarPerSqm: 22100,
    propertyCount: 2450,
    valueChangePct: 9.8,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
  },
];

const LIVE_SUMMARY: SuburbSummaryResponse = {
  kpis: {
    totalSuburbs: 744,
    valuedSuburbs: 659,
    totalResidentialProperties: 540120,
    metroMedianValueZar: 2150000,
    metroMeanValueZar: 3120000,
    metroMedianZarPerSqm: 14800,
    metroMedianValueChangePct: 11.4,
    p25ValueZar: 1100000,
    p50ValueZar: 2150000,
    p75ValueZar: 4200000,
    p90ValueZar: 7900000,
  },
  valuationBands: [
    { label: '< R1M', minZar: null, maxZar: 1000000, suburbCount: 140, propertyCount: 180000, sharePct: 21.2 },
    { label: 'R1M – R2.5M', minZar: 1000000, maxZar: 2500000, suburbCount: 245, propertyCount: 210000, sharePct: 37.2 },
    { label: 'R2.5M – R5M', minZar: 2500000, maxZar: 5000000, suburbCount: 164, propertyCount: 95000, sharePct: 24.9 },
    { label: 'R5M – R10M', minZar: 5000000, maxZar: 10000000, suburbCount: 78, propertyCount: 41000, sharePct: 11.8 },
    { label: '> R10M', minZar: 10000000, maxZar: null, suburbCount: 32, propertyCount: 14120, sharePct: 4.9 },
  ],
  topByMedianValue: LIVE_SUBURBS,
  topMovers: LIVE_SUBURBS,
  bottomMovers: [LIVE_SUBURBS[1]],
  topByZarPerSqm: LIVE_SUBURBS,
  provenance: {
    badge: 'CCT Open Data Portal — municipal valuation roll GV2025',
    source: 'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)',
    termsUrl: 'https://www.capetown.gov.za/General/Terms-of-use-open-data',
    commercialClearanceApproved: false,
  },
  lastUpdated: '2026-12-27T00:00:00.000Z',
};

describe('AnalyticsPage live GV2025 & Spatial Workbench contracts', () => {
  it('removes all static seed data, fake terminal logs, synthetic parcel IDs, and BigQuery auto-run', () => {
    const source = fs.readFileSync(ANALYTICS_PAGE_PATH, 'utf8');

    assert.doesNotMatch(source, /\bREGIONAL_MARKET_DATA\b/);
    assert.doesNotMatch(source, /\brunTerminalSimulation\b/);
    assert.doesNotMatch(source, /ERF-104|ERF_202|ERF-705|ERF-1209|ERF-1420/);
    assert.doesNotMatch(source, /proximity_buffer_report\.csv|zoning_hazards_audit\.csv/);
    assert.doesNotMatch(source, /SEED DATA — DEMO/);
    // Lazy-loads SpatialQueryWorkbench and keeps @turf/* out of AnalyticsPage static imports
    assert.match(source, /lazy\(\s*\(\)\s*=>\s*import\(['"]@\/components\/analytics\/SpatialQueryWorkbench['"]\)/);
    assert.doesNotMatch(source, /from ['"]@turf\//);
  });

  it('renders live GV2025 KPIs, comparison cards, provenance banner, CoCT footer, and 503 chart-only notice', () => {
    const html = renderToStaticMarkup(
      <ProfileContext.Provider value={mockProfileContext}>
        <AnalyticsPage
          initialSummary={LIVE_SUMMARY}
          initialSuburbs={LIVE_SUBURBS}
          initialChoroplethUnavailable="Suburb boundary polygons are not built on this environment (HTTP 503). Displaying chart and table analytics in chart-only mode."
        />
      </ProfileContext.Provider>,
    );

    assert.ok(html.includes('Live GV2025 Roll Analytics'));
    assert.ok(html.includes('Sea Point'));
    assert.ok(html.includes('Claremont'));
    assert.ok(html.includes('Data Provenance &amp; Terms of Use'));
    assert.ok(html.includes('City of Cape Town Open Data Terms of Use'));
    assert.ok(html.includes('chart-only mode'));
    assert.ok(html.includes('Export CSV'));
    assert.ok(html.includes('Export JSON'));
    assert.ok(html.includes('Export GeoJSON'));
  });

  it('renders actionable upstream error state without static seed fallback when /api/suburbs/summary fails', () => {
    const html = renderToStaticMarkup(
      <ProfileContext.Provider value={mockProfileContext}>
        <AnalyticsPage
          initialSummary={null}
          initialSuburbs={[]}
          initialError="The City of Cape Town valuation roll did not respond in time."
        />
      </ProfileContext.Provider>,
    );

    assert.ok(html.includes('Live valuation roll unavailable'));
    assert.ok(html.includes('Retry Live Fetch'));
    assert.ok(!html.includes('Atlantic Seaboard (Clifton, Camps Bay, Sea Point)'));
  });
});
