/**
 * ============================================================
 * FILE: src/components/ui/__tests__/accessibleChartsAdoption.unit.test.tsx
 * PURPOSE:
 *   SSR unit tests using `react-dom/server` `renderToStaticMarkup` verifying
 *   that all six updated chart components render `AccessibleChartContainer`
 *   with `role="img"`, non-empty dynamic `aria-label`, `aria-hidden="true"`,
 *   and sibling `sr-only` semantic tables (where appropriate).
 *
 * RESPONSIBILITIES:
 *   - Verify PropertyRiskPanel renders role="img", dynamic aria-label,
 *     aria-hidden="true" on inner <svg>, and no redundant sr-only table
 *   - Verify PropertyPDFReport renders role="img", dynamic aria-label,
 *     aria-hidden="true" on inner <svg>, and no redundant sr-only table
 *   - Verify FutureValuationMLPanel renders role="img", dynamic aria-label,
 *     aria-hidden="true", and sibling sr-only table with formatted ZAR values
 *   - Verify DealsTab (compare view) renders role="img", dynamic aria-label,
 *     and no redundant sr-only table
 *   - Verify AnalyticsPage renders 4 role="img" charts (3 with sibling sr-only
 *     tables and 1 zoning donut chart without redundant tableData)
 *   - Verify FeatureVerificationPage renders Predictive Analytics LineChart
 *     with role="img", dynamic aria-label, and sibling sr-only table
 *
 * ARCHITECTURE ROLE:
 *   Deterministic SSR-based unit test executed via `node:test` + `tsx`.
 *
 * DEPENDENCIES:
 *   - react, react-dom/server, node:test, node:assert/strict
 *   - PropertyRiskPanel, PropertyPDFReport, FutureValuationMLPanel, DealsTab,
 *     AnalyticsPage, FeatureVerificationPage
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to verify AccessibleChartContainer adoption across
 *     all nine updated charts.
 * ============================================================
 */

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { PropertyRiskPanel } from '@/components/risk/PropertyRiskPanel';
import { PropertyPDFReport } from '@/components/report/PropertyPDFReport';
import { FutureValuationMLPanel } from '@/components/property/FutureValuationMLPanel';
import { DealsTab } from '@/components/map/drawer/DealsTab';
import { AnalyticsPage } from '@/pages/app/AnalyticsPage';
import { FeatureVerificationPage } from '@/pages/app/FeatureVerificationPage';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import { AuthProvider } from '@/contexts/AuthContext';
import type { PropertyRiskResult } from '@/types/risk';

const mockProfileContext: ProfileContextValue = {
  profile: {
    uid: 'test-user-1',
    fullName: 'Test Analyst',
    role: 'super_admin',
    tenantId: 'tenant-1',
    tenantName: 'CapeWise QA',
    defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
    defaultZoom: 14,
    defaultBasemap: 'hybrid',
    theme: 'light',
  },
  loading: false,
  error: null,
  updateProfile: async () => {},
  isAdmin: true,
  isSuperAdmin: true,
  isTenantAdmin: false,
  browseMode: 'admin',
  toggleBrowseMode: () => {},
  setBrowseMode: () => {},
};

function countMatches(html: string, pattern: RegExp): number {
  return (html.match(pattern) ?? []).length;
}

describe('AccessibleChartContainer adoption across updated chart components', () => {
  test('PropertyRiskPanel wraps native SVG gauge in role="img" with dynamic aria-label and aria-hidden SVG', () => {
    const risk: PropertyRiskResult = {
      totalScore: 68,
      band: 'High',
      confidenceScore: 82,
      confidenceBand: 'High',
      subScores: [
        { category: 'Flood Exposure', score: 72, label: 'High', factors: ['Within 1:100 year flood buffer'] },
      ],
      missingData: [],
      evaluatedAt: '2026-12-26T00:00:00.000Z',
    };

    const html = renderToStaticMarkup(<PropertyRiskPanel risk={risk} />);

    assert.ok(html.includes('role="img"'), 'should render role="img" wrapper');
    assert.ok(
      html.includes('aria-label="Property risk score gauge. Score 68 out of 100, High Risk."'),
      'should announce live score and risk band in aria-label',
    );
    assert.ok(
      html.includes('viewBox="0 0 200 115" class="w-full h-full overflow-visible" aria-hidden="true"'),
      'should hide inner decorative SVG with aria-hidden="true"',
    );
    assert.ok(!html.includes('<table class="sr-only">'), 'should omit redundant sr-only table');
  });

  test('PropertyPDFReport wraps native SVG trend chart in role="img" with dynamic summary and aria-hidden SVG', () => {
    const html = renderToStaticMarkup(
      <PropertyPDFReport
        properties={{
          erfNumber: '12345',
          allotmentArea: 'CLAREMONT',
          zoning: 'SR1',
          officialValue: 3200000,
          valuationHistory: [
            { year: 2020, value: 2400000 },
            { year: 2022, value: 2750000 },
            { year: 2024, value: 3000000 },
            { year: 2026, value: 3200000 },
          ],
          areaSqm: 640,
        }}
        lngLat={[18.465, -33.98]}
        layerId="parcels"
      />,
    );

    assert.ok(html.includes('role="img"'), 'should render role="img" wrapper');
    assert.ok(
      html.includes('aria-label="6-year valuation momentum chart.'),
      'should include descriptive label and dynamic summary',
    );
    assert.ok(
      html.includes('viewBox="0 0 640 120" class="w-full h-full" aria-hidden="true"'),
      'should mark native SVG aria-hidden="true" so child <text> nodes do not echo',
    );
    assert.ok(
      html.includes('w-full max-w-[640px] h-[120px]'),
      'should preserve explicit print layout dimensions',
    );
    assert.ok(!html.includes('<table class="sr-only">'), 'should omit redundant sr-only table');
  });

  test('FutureValuationMLPanel wraps AreaChart with role="img", aria-hidden canvas, and sibling sr-only table', () => {
    const html = renderToStaticMarkup(
      <FutureValuationMLPanel
        currentValuation={4200000}
        suburb="Claremont"
        zoning="SR1 - Single Residential"
        areaSqm={700}
      />,
    );

    assert.ok(html.includes('role="img"'), 'should render role="img" wrapper');
    assert.ok(
      html.includes('aria-label="Property valuation projection curve area chart.'),
      'should render descriptive aria-label',
    );
    assert.ok(html.includes('Claremont'), 'should include suburb in dynamic summary');
    assert.ok(html.includes('aria-hidden="true"'), 'should hide visual chart canvas when tableData is present');
    assert.ok(html.includes('<table class="sr-only">'), 'should render sibling sr-only table');
    assert.ok(html.includes('<caption>Valuation Curve (Claremont, 2018–2031)</caption>'), 'should render table caption');
    assert.ok(html.includes('<th scope="col">Year</th>'), 'should render column headers');
    assert.ok(html.includes('<th scope="row">2018</th>'), 'should render row headers');
    assert.ok(html.includes('<th scope="row">2026</th>'), 'should include current year row');
    assert.ok(html.includes('<th scope="row">2031</th>'), 'should include target horizon year row');
  });

  test('DealsTab compare view wraps BarChart with role="img" and dynamic summary without redundant sr-only table', () => {
    const dealsProps = {
      feature: {
        id: 'parcel-1',
        erfNumber: '1001',
        allotmentArea: 'Claremont',
        zoning: 'SR1',
        lastValuation: 2500000,
        areaSqm: 600,
      },
      featureAnnotations: [],
      isEditingNote: false,
      setIsEditingNote: () => {},
      startEditNote: () => {},
      deleteAnnotation: () => {},
      getProjectName: () => 'Test Project',
      assembledParcels: [],
      onRemoveAssembledParcel: () => {},
      onClearAssembly: () => {},
      onAddCurrentFeatureToAssembly: () => {},
      onToggle3dEnvelope: () => {},
      is3dEnvelopeActive: false,
      isAddDealOpen: false,
      setIsAddDealOpen: () => {},
      handleCompareClick: () => {},
      isComparing: () => false,
      compareItems: [
        {
          id: 'parcel-2',
          type: 'parcel',
          label: 'Erf 2002',
          data: {
            id: 'parcel-2',
            erfNumber: '2002',
            allotmentArea: 'Claremont',
            zoning: 'GR2',
            lastValuation: 3100000,
            areaSqm: 720,
          },
        },
      ],
      activeTab: 'compare',
    } as unknown as React.ComponentProps<typeof DealsTab>;

    const html = renderToStaticMarkup(<DealsTab {...dealsProps} />);

    assert.ok(html.includes('role="img"'), 'should render role="img" wrapper');
    assert.ok(
      html.includes('aria-label="Visual variance analysis bar chart. Compares Erf 1001'),
      'should include both compared erven in dynamic summary',
    );
    assert.ok(html.includes('Erf 2002'), 'should reference compared erf in summary');
    assert.ok(!html.includes('<table class="sr-only">'), 'should omit redundant sr-only table');
  });

  test('AnalyticsPage wraps all 4 Recharts charts with 3 sibling sr-only tables and 1 table-free donut chart', () => {
    const sampleSuburbs = [
      {
        suburb: 'Camps Bay',
        medianValueZar: 18500000,
        zarPerSqm: 28500,
        propertyCount: 1420,
        valueChangePct: 16.2,
        provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
      },
      {
        suburb: 'Sea Point',
        medianValueZar: 6200000,
        zarPerSqm: 24100,
        propertyCount: 3150,
        valueChangePct: 14.8,
        provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
      },
    ];
    const html = renderToStaticMarkup(
      <ProfileContext.Provider value={mockProfileContext}>
        <AnalyticsPage
          initialSuburbs={sampleSuburbs}
          initialSummary={{
            totalSuburbs: 2,
            valuedSuburbs: 2,
            totalProperties: 4570,
            medianValuationZar: 12350000,
            medianZarPerSqm: 26300,
            medianValueChangePct: 15.5,
            valuationBands: [
              { label: '< R1M', minZar: null, maxZar: 1000000, suburbCount: 0, propertyCount: 0, percentage: 0 },
              { label: 'R1M – R2.5M', minZar: 1000000, maxZar: 2500000, suburbCount: 0, propertyCount: 0, percentage: 0 },
              { label: 'R2.5M – R5M', minZar: 2500000, maxZar: 5000000, suburbCount: 0, propertyCount: 0, percentage: 0 },
              { label: 'R5M – R10M', minZar: 5000000, maxZar: 10000000, suburbCount: 1, propertyCount: 3150, percentage: 50 },
              { label: '> R10M', minZar: 10000000, maxZar: null, suburbCount: 1, propertyCount: 1420, percentage: 50 },
            ],
            topByValuation: sampleSuburbs,
            topByGrowth: sampleSuburbs,
            topByZarPerSqm: sampleSuburbs,
            source: 'City of Cape Town Open Data Portal — Valuations_Suburbs_for_2022_and_2025 (GV2025)',
            provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
            lastUpdated: '2026-12-27T00:00:00.000Z',
          }}
        />
      </ProfileContext.Provider>,
    );

    assert.equal(countMatches(html, /role="img"/g), 4, 'should render 4 role="img" chart containers');
    assert.equal(
      countMatches(html, /<table class="sr-only">/g),
      3,
      'should render 3 sibling sr-only tables (omitting redundant table on valuation band donut chart)',
    );
    assert.ok(
      html.includes('aria-label="Top suburbs by GV2025 median valuation bar chart.'),
      'should label top valuation BarChart',
    );
    assert.ok(
      html.includes('aria-label="Valuation band distribution donut chart.'),
      'should label valuation band PieChart',
    );
    assert.ok(
      html.includes('aria-label="GV2022 to GV2025 growth leaders bar chart.'),
      'should label growth leaders BarChart',
    );
    assert.ok(
      html.includes('aria-label="Top suburbs by rate per square metre bar chart.'),
      'should label ZAR/sqm BarChart',
    );
    assert.ok(html.includes('<th scope="col">GV2025 Median Valuation</th>'), 'should render top valuation table headers');
    assert.ok(html.includes('<th scope="col">GV2022 to GV2025 Change</th>'), 'should render growth leaders table headers');
    assert.ok(html.includes('<th scope="col">Rate per m² (ZAR)</th>'), 'should render ZAR/sqm table headers');
    assert.ok(html.includes('<th scope="row">Camps Bay</th>'), 'should render suburb row header');
  });

  test('FeatureVerificationPage wraps Predictive Analytics LineChart with role="img" and sibling sr-only table', () => {
    const html = renderToStaticMarkup(
      <AuthProvider>
        <ProfileContext.Provider value={mockProfileContext}>
          <FeatureVerificationPage />
        </ProfileContext.Provider>
      </AuthProvider>,
    );

    assert.ok(html.includes('role="img"'), 'should render role="img" wrapper');
    assert.ok(
      html.includes('aria-label="Predictive analytics and temporal charting line chart.'),
      'should render descriptive aria-label and dynamic summary',
    );
    assert.ok(html.includes('aria-hidden="true"'), 'should hide visual chart canvas when tableData is present');
    assert.ok(html.includes('<table class="sr-only">'), 'should render sibling sr-only table');
    assert.ok(html.includes('<th scope="col">Baseline Model Index (%)</th>'), 'should render baseline column header');
    assert.ok(html.includes('<th scope="col">Precinct Alpha Forecast (%)</th>'), 'should render active series column header');
    assert.ok(html.includes('<th scope="row">2020</th><td>120%</td><td>110%</td>'), 'should render 2020 row values');
    assert.ok(html.includes('<th scope="row">2030</th><td>228%</td><td>238%</td>'), 'should render 2030 row values');
  });
});
