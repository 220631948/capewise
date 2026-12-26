/**
 * ============================================================
 * FILE: src/components/__tests__/ChartAndSvgAccessibility.unit.test.tsx
 * PURPOSE:
 *   Deterministic SSR unit tests verifying WCAG 2.2 SC 1.1.1 non-text
 *   content accessibility across all six updated chart and SVG components:
 *   AnalyticsPage, FeatureVerificationPage, DealsTab, FutureValuationMLPanel,
 *   PropertyRiskPanel, and PropertyPDFReport.
 *
 * RESPONSIBILITIES:
 *   - Verify all seven Recharts charts render inside AccessibleChartContainer
 *     with role="img" and dynamic aria-label attributes
 *   - Verify all five tooltip-only Recharts charts render sibling sr-only
 *     tables with <caption>, <th scope="col">, and <th scope="row">
 *   - Verify charts with adjacent visible legends/tables (AnalyticsPage PieChart
 *     and DealsTab BarChart) omit duplicate sr-only tables
 *   - Verify PropertyRiskPanel native <svg> gauge exposes role="img", <title>,
 *     and dynamic aria-label containing score and band while keeping w-48 h-28
 *   - Verify PropertyPDFReport native <svg> trend chart exposes role="img",
 *     dynamic aria-label, <title>, <desc>, and aria-hidden="true" on label <g>
 *     nodes while keeping print:break-inside-avoid
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test executed via node:test + tsx (npm run test:discover).
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - react, react-dom/server
 *   - AuthContext, ProfileContext, and the six target components
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to verify all nine SC 1.1.1 chart and SVG fixes.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AuthContext } from '@/contexts/AuthContext';
import { ProfileContext, type ProfileContextValue } from '@/contexts/useProfile';
import { AnalyticsPage } from '@/pages/app/AnalyticsPage';
import { FeatureVerificationPage } from '@/pages/app/FeatureVerificationPage';
import { DealsTab } from '@/components/map/drawer/DealsTab';
import { FutureValuationMLPanel } from '@/components/property/FutureValuationMLPanel';
import { PropertyRiskPanel } from '@/components/risk/PropertyRiskPanel';
import { PropertyPDFReport } from '@/components/report/PropertyPDFReport';
import type { PropertyRiskResult } from '@/types/risk';
import type { DrawerTabComponentProps } from '@/components/map/drawer/types';

const mockAuthValue = {
  user: null,
  claims: { role: 'tenant_admin', tenantId: 'tenant-1' },
  loading: false,
  isProvisioningWorkspace: false,
  isAuthReady: true,
  googleAccessToken: null,
  signInWithGoogle: async () => {},
  signUpWithEmail: async () => {},
  signInWithEmail: async () => {},
  provisionPersonalWorkspace: async () => {},
  logout: async () => {},
  isSuperAdmin: () => false,
  hasPermission: () => true,
  role: 'tenant_admin',
  refreshCustomClaims: async () => {},
  logPermissionDeniedError: () => {},
} as unknown as React.ContextType<typeof AuthContext>;

const mockProfileValue: ProfileContextValue = {
  profile: {
    uid: 'user-1',
    fullName: 'Test Analyst',
    role: 'tenant_admin',
    tenantId: 'tenant-1',
    defaultMapCenter: { lat: -33.9249, lng: 18.4241 },
    defaultZoom: 14,
    defaultBasemap: 'streets',
    theme: 'light',
  },
  loading: false,
  error: null,
  updateProfile: async () => {},
  isAdmin: true,
  isSuperAdmin: false,
  isTenantAdmin: true,
  browseMode: 'admin',
  toggleBrowseMode: () => {},
  setBrowseMode: () => {},
};

function withAppProviders(element: React.ReactElement): React.ReactElement {
  return (
    <AuthContext.Provider value={mockAuthValue}>
      <ProfileContext.Provider value={mockProfileValue}>
        {element}
      </ProfileContext.Provider>
    </AuthContext.Provider>
  );
}

function countOccurrences(haystack: string, needle: string): number {
  let count = 0;
  let idx = 0;
  while ((idx = haystack.indexOf(needle, idx)) !== -1) {
    count += 1;
    idx += needle.length;
  }
  return count;
}

describe('Chart and SVG WCAG 2.2 SC 1.1.1 accessibility', () => {
  it('AnalyticsPage wraps all 4 Recharts charts in AccessibleChartContainer and adds sr-only tables only to the 3 tooltip-only charts', () => {
    const html = renderToStaticMarkup(withAppProviders(<AnalyticsPage />));

    // All 4 charts have role="img" with descriptive aria-labels
    assert.ok(
      html.includes('role="img" aria-label="Average valuation progression trend area chart.'),
      'AreaChart should render role="img" and dynamic valuation trend aria-label',
    );
    assert.ok(
      html.includes('role="img" aria-label="Zoning classification share pie chart.'),
      'PieChart should render role="img" and dynamic zoning share aria-label',
    );
    assert.ok(
      html.includes('role="img" aria-label="Investment segment share bar chart.'),
      'Property type BarChart should render role="img" and dynamic segment share aria-label',
    );
    assert.ok(
      html.includes('role="img" aria-label="Sub-market valuation benchmark bar chart.'),
      'Sub-area BarChart should render role="img" and dynamic sub-area benchmark aria-label',
    );

    // Exactly 3 sr-only tables (PieChart omits tableData because adjacent legend displays all values)
    assert.equal(
      countOccurrences(html, '<table class="sr-only">'),
      3,
      'AnalyticsPage should render exactly 3 sr-only tables (omitting PieChart)',
    );
    assert.ok(html.includes('<caption>Average valuation progression trend for '), 'AreaChart table should include caption');
    assert.ok(html.includes('<caption>Investment segment share for '), 'Property type BarChart table should include caption');
    assert.ok(html.includes('<caption>Sub-market average price by area for '), 'Sub-area BarChart table should include caption');
    assert.ok(html.includes('<th scope="col">Year</th>'), 'AreaChart table should include column header');
    assert.ok(html.includes('<th scope="row">2020</th>'), 'AreaChart table should include row header');
    assert.ok(html.includes('<th scope="col">Property Type</th>'), 'Property type table should include column header');
    assert.ok(html.includes('<th scope="col">Sub-Area</th>'), 'Sub-area table should include column header');
  });

  it('FeatureVerificationPage wraps the Predictive Analytics LineChart in AccessibleChartContainer with sr-only table', () => {
    const html = renderToStaticMarkup(withAppProviders(<FeatureVerificationPage />));

    assert.ok(
      html.includes('role="img" aria-label="Predictive analytics and temporal forecast line chart.'),
      'LineChart should render role="img" and dynamic forecast aria-label',
    );
    assert.ok(
      html.includes('Precinct Alpha Forecast compared with Baseline Model index from 2020 to 2030'),
      'LineChart aria-label should include dynamic series summary',
    );
    assert.equal(
      countOccurrences(html, '<table class="sr-only">'),
      1,
      'FeatureVerificationPage should render 1 sr-only data table for the LineChart',
    );
    assert.ok(
      html.includes('<caption>Predictive survey index (Precinct Alpha Forecast vs Baseline Model, 2020–2030)</caption>'),
      'LineChart table should include caption',
    );
    assert.ok(html.includes('<th scope="col">Year</th>'), 'LineChart table should include Year column header');
    assert.ok(html.includes('<th scope="col">Baseline Model Index (%)</th>'), 'LineChart table should include Baseline column header');
    assert.ok(html.includes('<th scope="row">2020</th>'), 'LineChart table should include 2020 row header');
  });

  it('DealsTab wraps the Visual Variance Analysis BarChart in AccessibleChartContainer without duplicating an sr-only table', () => {
    const props = {
      feature: {
        id: 'parcel-1',
        erfNumber: '1234',
        allotmentArea: 'Sea Point',
        zoning: 'GR4',
        lastValuation: 4500000,
        areaSqm: 600,
      },
      featureAnnotations: [],
      isEditingNote: false,
      setIsEditingNote: () => {},
      startEditNote: () => {},
      deleteAnnotation: () => {},
      getProjectName: () => undefined,
      assembledParcels: [],
      onRemoveAssembledParcel: () => {},
      onClearAssembly: () => {},
      onAddCurrentFeatureToAssembly: () => {},
      onToggle3dEnvelope: () => {},
      is3dEnvelopeActive: false,
      isAddDealOpen: false,
      setIsAddDealOpen: () => {},
      handleCompareClick: () => {},
      isComparing: () => true,
      compareItems: [
        {
          id: 'parcel-2',
          type: 'parcel',
          data: {
            id: 'parcel-2',
            erfNumber: '5678',
            allotmentArea: 'Green Point',
            zoning: 'SR1',
            lastValuation: 5200000,
            areaSqm: 750,
          },
        },
      ],
      activeTab: 'compare',
    } as unknown as DrawerTabComponentProps;

    const html = renderToStaticMarkup(<DealsTab {...props} />);

    assert.ok(
      html.includes('role="img" aria-label="Side-by-side parcel variance comparison bar chart.'),
      'DealsTab BarChart should render role="img" and dynamic aria-label',
    );
    assert.ok(
      html.includes('Comparing Erf 1234') && html.includes('against Erf 5678'),
      'DealsTab BarChart aria-label should compare both Erf numbers dynamically',
    );
    assert.equal(
      countOccurrences(html, '<table class="sr-only">'),
      0,
      'DealsTab should omit sr-only table because the visible comparison table precedes the chart',
    );
  });

  it('FutureValuationMLPanel wraps the Valuation Curve AreaChart in AccessibleChartContainer with dynamic summary and sr-only table', () => {
    const html = renderToStaticMarkup(
      <FutureValuationMLPanel
        currentValuation={4200000}
        suburb="Camps Bay"
        zoning="SR1"
        areaSqm={700}
      />,
    );

    assert.ok(
      html.includes('role="img" aria-label="Property valuation projection curve area chart.'),
      'FutureValuationMLPanel AreaChart should render role="img" and aria-label',
    );
    assert.ok(
      html.includes('5-year projection to 2031 for Camps Bay'),
      'FutureValuationMLPanel aria-label should include suburb and projection horizon',
    );
    assert.equal(
      countOccurrences(html, '<table class="sr-only">'),
      1,
      'FutureValuationMLPanel should render 1 sr-only data table',
    );
    assert.ok(
      html.includes('<caption>Historical and projected property valuations for Camps Bay (2018–2031)</caption>'),
      'FutureValuationMLPanel table should include caption',
    );
    assert.ok(html.includes('<th scope="col">Year</th>'), 'FutureValuationMLPanel table should include Year column header');
    assert.ok(html.includes('<th scope="col">Historical Valuation</th>'), 'FutureValuationMLPanel table should include Historical column header');
    assert.ok(html.includes('<th scope="col">Projected Valuation</th>'), 'FutureValuationMLPanel table should include Projected column header');
    assert.ok(html.includes('<th scope="row">2018</th>'), 'FutureValuationMLPanel table should include 2018 row header');
  });

  it('PropertyRiskPanel annotates the native SVG risk gauge directly with role="img", <title>, and dynamic score/band aria-label', () => {
    const risk: PropertyRiskResult = {
      totalScore: 68,
      band: 'High',
      confidenceScore: 82,
      confidenceBand: 'High',
      subScores: [
        { category: 'Flood Risk', score: 72, label: 'High', factors: ['Within 1:100 year flood buffer'] },
      ],
      missingData: [],
      evaluatedAt: '2026-12-26T00:00:00Z',
    };

    const html = renderToStaticMarkup(<PropertyRiskPanel risk={risk} />);

    assert.ok(
      html.includes('<div class="w-48 h-28 relative flex items-end justify-center"><svg viewBox="0 0 200 115"'),
      'PropertyRiskPanel must preserve w-48 h-28 container directly wrapping the native <svg>',
    );
    assert.ok(
      html.includes('role="img" aria-label="Risk gauge score 68 out of 100, High risk"'),
      'PropertyRiskPanel <svg> must expose role="img" and dynamic aria-label with score and band',
    );
    assert.ok(
      html.includes('<title>Risk gauge score 68 out of 100, High risk</title>'),
      'PropertyRiskPanel <svg> must include a <title> element with score and band',
    );
    assert.equal(
      countOccurrences(html, '<table class="sr-only">'),
      0,
      'PropertyRiskPanel must not add an sr-only table',
    );
  });

  it('PropertyPDFReport annotates the native SVG trend chart directly with role="img", dynamic aria-label, <title>, <desc>, and aria-hidden label groups', () => {
    const html = renderToStaticMarkup(
      <PropertyPDFReport
        properties={{
          ERF_NO: '4512',
          allotmentArea: 'CLAREMONT',
          ZONING: 'SR1',
          officialValue: 3500000,
          areaSqm: 520,
          valuationHistory: [
            { year: 2020, value: 2400000 },
            { year: 2023, value: 2950000 },
            { year: 2026, value: 3500000 },
          ],
        }}
        lngLat={[18.4682, -33.9806]}
        layerId="cadastre-parcels"
      />,
    );

    assert.ok(
      html.includes('print:break-inside-avoid'),
      'PropertyPDFReport must preserve print:break-inside-avoid on the chart card',
    );
    assert.ok(
      /<svg[^>]*viewBox="0 0 640 120"[^>]*role="img"[^>]*aria-label="[^"]*valuation trend chart from \d{4} to \d{4}[^"]*"/.test(html),
      'PropertyPDFReport <svg> must expose role="img" and dynamic aria-label summarizing year span and valuation range',
    );
    assert.ok(
      /<title>\d+-Year Valuation Momentum Chart \(\d{4}–\d{4}\)<\/title>/.test(html),
      'PropertyPDFReport <svg> must include a <title> child element',
    );
    assert.ok(
      /<desc>Historical valuation trajectory from [^<]+<\/desc>/.test(html),
      'PropertyPDFReport <svg> must include a <desc> child element',
    );
    assert.ok(
      html.includes('<g aria-hidden="true"><circle'),
      'PropertyPDFReport <svg> must mark internal <g> nodes holding <text> labels with aria-hidden="true"',
    );
    assert.equal(
      countOccurrences(html, '<table class="sr-only">'),
      0,
      'PropertyPDFReport must not add an sr-only table alongside the visible historical valuation table',
    );
  });
});
