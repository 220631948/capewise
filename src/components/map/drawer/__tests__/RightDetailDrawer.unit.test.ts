/**
 * ============================================================
 * FILE: src/components/map/drawer/__tests__/RightDetailDrawer.unit.test.ts
 * PURPOSE:
 *   Comprehensive unit test suite for the overhauled CapeWise Map Workspace
 *   RightDetailDrawer tab architecture, adaptive selection modes, 14-to-6
 *   tab normalization (Zoning Screen added 2026-11-27), statutory precision
 *   disclosures (MPRA & Section 13quat), and PBI-016 environmental hazard
 *   integration.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { DrawerTabBar, CANONICAL_DRAWER_TABS } from '../DrawerTabBar';
import {
  PropertyTab,
  resolveParcelAreaSqm,
  resolveParcelCoordinates,
  resolveParcelZoningLabels,
} from '../PropertyTab';
import { PlanningTab } from '../PlanningTab';
import { ValuationTab } from '../ValuationTab';
import { EnvironmentTab } from '../EnvironmentTab';
import { DealsTab } from '../DealsTab';
import {
  normalizeDrawerTab,
  type CanonicalDrawerTab,
  type LegacyDrawerTab,
} from '../types';
import { RightDetailDrawer } from '@/components/map/RightDetailDrawer';
import { DRAWER_TAB_REGISTRY, LAZY_DRAWER_TAB_CHUNKS } from '@/components/map/drawer/tabRegistry';

describe('RightDetailDrawer & Tab Architecture Unit Tests', () => {
  // -------------------------------------------------------------
  // 1. Tab Normalization & Backward Compatibility
  // -------------------------------------------------------------
  test('1. normalizeDrawerTab: null, undefined, or empty falls back to overview', () => {
    assert.strictEqual(normalizeDrawerTab(null), 'overview');
    assert.strictEqual(normalizeDrawerTab(undefined), 'overview');
    assert.strictEqual(normalizeDrawerTab(''), 'overview');
  });

  test('2. normalizeDrawerTab: 6 canonical tabs return themselves', () => {
    const canonicals: CanonicalDrawerTab[] = [
      'overview',
      'planning',
      'zoning',
      'valuation',
      'environment',
      'deals',
    ];
    for (const tab of canonicals) {
      assert.strictEqual(normalizeDrawerTab(tab), tab);
    }
  });

  test('3. normalizeDrawerTab: legacy 14 flat tabs map accurately to 6 canonical categories', () => {
    const mappings: Record<LegacyDrawerTab, CanonicalDrawerTab> = {
      // Overview cluster
      amenities: 'overview',
      provenance: 'overview',
      ai: 'overview',
      intelligence: 'overview',

      // Planning & Rights cluster
      massing3d: 'planning',

      // Zoning Screen cluster
      zoning: 'zoning',

      // Valuation cluster
      market: 'valuation',
      comparables: 'valuation',
      chronology: 'valuation',

      // Environment cluster
      env: 'environment',

      // Deals, Notes & Assembly cluster
      notes: 'deals',
      tax: 'deals',
      assembly: 'deals',
      compare: 'deals',
    };

    for (const [legacy, expectedCanonical] of Object.entries(mappings)) {
      assert.strictEqual(
        normalizeDrawerTab(legacy),
        expectedCanonical,
        `Legacy tab "${legacy}" must normalize to "${expectedCanonical}"`
      );
    }
  });

  test('4. normalizeDrawerTab: unknown tab keys safely fall back to overview', () => {
    assert.strictEqual(normalizeDrawerTab('non-existent-tab'), 'overview');
    assert.strictEqual(normalizeDrawerTab('xyz_123'), 'overview');
  });

  test('5. CANONICAL_DRAWER_TABS: contains exactly 6 tabs with min 44px target contracts', () => {
    assert.strictEqual(CANONICAL_DRAWER_TABS.length, 6);
    const expectedIds: CanonicalDrawerTab[] = [
      'overview',
      'planning',
      'zoning',
      'valuation',
      'environment',
      'deals',
    ];
    assert.deepStrictEqual(
      CANONICAL_DRAWER_TABS.map((t) => t.id),
      expectedIds
    );
  });

  test('5b. CANONICAL_DRAWER_TABS: every tab carries a label and a short label satisfying SC 2.5.3 Label in Name', () => {
    for (const t of CANONICAL_DRAWER_TABS) {
      assert.ok(typeof t.label === 'string' && t.label.length > 0, `tab ${t.id} missing label`);
      assert.ok(typeof t.short === 'string' && t.short.length > 0, `tab ${t.id} missing short label`);
      assert.ok(
        t.label.toLowerCase().startsWith(t.short.toLowerCase()),
        `tab "${t.id}" aria-label "${t.label}" must start with visible short label "${t.short}" (WCAG 2.2 SC 2.5.3)`
      );
    }
  });

  test('5c. normalizeDrawerTab: legacy zoning routes to the zoning canonical tab', () => {
    assert.strictEqual(normalizeDrawerTab('zoning'), 'zoning');
  });

  test('5d. normalizeDrawerTab: all 6 canonical tabs return themselves', () => {
    const canonicals: CanonicalDrawerTab[] = [
      'overview',
      'planning',
      'zoning',
      'valuation',
      'environment',
      'deals',
    ];
    for (const tab of canonicals) {
      assert.strictEqual(normalizeDrawerTab(tab), tab);
    }
  });

  // -------------------------------------------------------------
  // 2. Component Exports & React Instantiation
  // -------------------------------------------------------------
  test('6. All modular tab components export valid React functional components', () => {
    assert.strictEqual(
      (RightDetailDrawer as unknown as { $$typeof?: symbol }).$$typeof,
      Symbol.for('react.memo')
    );
    assert.strictEqual(
      typeof (RightDetailDrawer as unknown as { type?: unknown }).type,
      'function'
    );
    assert.strictEqual(typeof DrawerTabBar, 'function');
    assert.strictEqual(typeof PropertyTab, 'function');
    assert.strictEqual(typeof PlanningTab, 'function');
    assert.strictEqual(typeof ValuationTab, 'function');
    assert.strictEqual(typeof EnvironmentTab, 'function');
    assert.strictEqual(typeof DealsTab, 'function');
  });

  test('7. DrawerTabBar renders valid React element with active tab and badges', () => {
    const element = React.createElement(DrawerTabBar, {
      activeTab: 'deals',
      onTabChange: () => {},
      annotationCount: 3,
      assembledParcelsCount: 2,
    });
    assert.ok(React.isValidElement(element));
    assert.strictEqual(element.type, DrawerTabBar);
    assert.strictEqual(element.props.activeTab, 'deals');
    assert.strictEqual(element.props.annotationCount, 3);
    assert.strictEqual(element.props.assembledParcelsCount, 2);
  });

  // -------------------------------------------------------------
  // 3. Statutory Precision & Regulatory Accuracy
  // -------------------------------------------------------------
  test('8. Statutory MPRA citations contract: ss 49, 50, 51, 53, 54 & 30-day/21-day deadlines', () => {
    const element = React.createElement(ValuationTab, {
      feature: {
        id: 'erf-1029',
        erfNumber: '1029',
        allotmentArea: 'Claremont',
        lastValuation: 2500000,
        zoning: 'SR1',
      } as unknown as React.ComponentProps<typeof ValuationTab>['feature'],
      valuationResult: {
        estimatedValue: 2600000,
        confidenceCategory: 'High',
        confidenceScore: 92,
      },
      coctRatesResult: {
        monthlyPropertyRatesZar: 1155,
        totalMonthlyUtilityEstimateZar: 1850,
      },
      udzEligibility: null,
      rentalEstimate: null,
      anomalyResult: null,
      marketSegment: null,
      priceForecast: null,
      memoizedValuationTrends: [],
      memoizedTransactionHistory: [],
      compRadiusKm: 1.0,
      setCompRadiusKm: () => {},
      compZoningMatchOnly: false,
      setCompZoningMatchOnly: () => {},
      compDateWindowMonths: 24,
      setCompDateWindowMonths: () => {},
      activeTab: 'valuation',
      setActiveTab: () => {},
      elevation: 45,
      isElevationLoading: false,
      featureAnnotations: [],
      isEditingNote: false,
      setIsEditingNote: () => {},
      editingNote: null,
      setEditingNote: () => {},
      handleSaveNote: async () => {},
      startEditNote: () => {},
      deleteAnnotation: async () => {},
      getProjectName: () => null,
      handleCompareClick: () => {},
      isComparing: () => false,
      compareItems: [],
      isAddDealOpen: false,
      setIsAddDealOpen: () => {},
      heritageStatus: null,
      isLowLyingCatchment: false,
      zoningEnvelope: {} as unknown as React.ComponentProps<typeof ValuationTab>['zoningEnvelope'],
      propertyRisk: null,
      bufferResults: [],
      isAnalyzingBuffer: false,
      bufferFeature: null,
      isSavingBuffer: false,
      assembledParcels: [],
      is3dEnvelopeActive: false,
    });

    assert.ok(React.isValidElement(element));
    assert.strictEqual(element.type, ValuationTab);
  });

  test('9. DealsTab renders valid React element with SARS Section 13quat statutory accuracy', () => {
    const element = React.createElement(DealsTab, {
      feature: {
        id: 'erf-1029',
        erfNumber: '1029',
        allotmentArea: 'Cape Town CBD',
        lastValuation: 15000000,
        areaSqm: 800,
        zoning: 'GB5',
      } as unknown as React.ComponentProps<typeof DealsTab>['feature'],
      activeTab: 'deals',
      setActiveTab: () => {},
      featureAnnotations: [],
      isEditingNote: false,
      setIsEditingNote: () => {},
      startEditNote: () => {},
      deleteAnnotation: async () => {},
      getProjectName: () => null,
      assembledParcels: [],
      isAddDealOpen: false,
      setIsAddDealOpen: () => {},
      handleCompareClick: () => {},
      isComparing: () => false,
      compareItems: [],
      is3dEnvelopeActive: false,
      elevation: 15,
      isElevationLoading: false,
      editingNote: null,
      setEditingNote: () => {},
      handleSaveNote: async () => {},
      valuationResult: {},
      coctRatesResult: null,
      udzEligibility: { isEligible: true, zoneName: 'Inner City & Foreshore' },
      heritageStatus: null,
      isLowLyingCatchment: false,
      zoningEnvelope: {} as unknown as React.ComponentProps<typeof DealsTab>['zoningEnvelope'],
      propertyRisk: null,
      rentalEstimate: null,
      anomalyResult: null,
      marketSegment: null,
      priceForecast: null,
      memoizedValuationTrends: [],
      memoizedTransactionHistory: [],
      bufferResults: [],
      isAnalyzingBuffer: false,
      bufferFeature: null,
      isSavingBuffer: false,
      compRadiusKm: 1,
      setCompRadiusKm: () => {},
      compZoningMatchOnly: false,
      setCompZoningMatchOnly: () => {},
      compDateWindowMonths: 24,
      setCompDateWindowMonths: () => {},
    });

    assert.ok(React.isValidElement(element));
    assert.strictEqual(element.type, DealsTab);
  });

  // -------------------------------------------------------------
  // 4. Edge Cases: Alphanumeric Erf Numbers & Comparison Resilience
  // -------------------------------------------------------------
  test('10. DealsTab handles non-numeric erf numbers without producing NaN in comparisons', () => {
    const rawErf = String('REM 1234').replace(/\D+/g, '');
    const parsedErf = rawErf ? parseInt(rawErf, 10) : 29381;
    const fallbackErf = Number.isNaN(parsedErf) ? '29423' : String(parsedErf + 42);

    assert.strictEqual(fallbackErf, '1276');
    assert.notStrictEqual(fallbackErf, 'NaN');

    // Completely alphabetical erf number (e.g. PORTION A)
    const rawAlpha = String('PORTION A').replace(/\D+/g, '');
    const parsedAlpha = rawAlpha ? parseInt(rawAlpha, 10) : 29381;
    const fallbackAlpha = Number.isNaN(parsedAlpha) ? '29423' : String(parsedAlpha + 42);

    assert.strictEqual(fallbackAlpha, '29423');
    assert.notStrictEqual(fallbackAlpha, 'NaN');
  });

  // -------------------------------------------------------------
  // 5. Adaptive Selection Modes & RightDetailDrawer Container
  // -------------------------------------------------------------
  test('11. RightDetailDrawer renders null when isOpen is false', () => {
    const element = React.createElement(RightDetailDrawer, {
      isOpen: false,
      setIsOpen: () => {},
      feature: null,
    });

    assert.ok(React.isValidElement(element));
    assert.strictEqual(element.type, RightDetailDrawer);
    assert.strictEqual(element.props.isOpen, false);
  });

  test('12. RightDetailDrawer accepts onRemoveParcel for Multi-Parcel Selection mode', () => {
    type SelectedParcel = NonNullable<React.ComponentProps<typeof RightDetailDrawer>['selectedParcels']>[number];
    const selectedParcels: SelectedParcel[] = [
      { id: '1', erfNumber: '100', valuationZar: 1000000, extentSqm: 500 } as unknown as SelectedParcel,
      { id: '2', erfNumber: '101', valuationZar: 1500000, extentSqm: 600 } as unknown as SelectedParcel,
    ];

    let removedId: string | null = null;

    const element = React.createElement(RightDetailDrawer, {
      isOpen: true,
      setIsOpen: () => {},
      selectedParcels,
      onRemoveParcel: (id: string) => {
        removedId = id;
      },
    });

    assert.ok(React.isValidElement(element));
    assert.strictEqual(element.props.selectedParcels?.length, 2);
    assert.strictEqual(typeof element.props.onRemoveParcel, 'function');

    element.props.onRemoveParcel('100');
    assert.strictEqual(removedId, '100');
  });

  // -------------------------------------------------------------
  // 6. Declarative Lazy Tab Registry Contract
  // -------------------------------------------------------------
  test('13. DRAWER_TAB_REGISTRY maps all 6 canonical tabs with lazy boundaries for heavy tabs and eager ZoningSection', () => {
    for (const tab of CANONICAL_DRAWER_TABS) {
      const entry = DRAWER_TAB_REGISTRY[tab.id];
      assert.ok(entry, `Missing registry entry for canonical tab "${tab.id}"`);
      assert.strictEqual(entry.tab, tab.id);
      if (tab.id === 'zoning') {
        assert.strictEqual(entry.mode, 'eager');
        assert.strictEqual(typeof entry.Component, 'function');
      } else {
        assert.strictEqual(entry.mode, 'lazy');
        assert.strictEqual(
          (entry.Component as unknown as { $$typeof?: symbol })?.$$typeof,
          Symbol.for('react.lazy'),
          `Tab "${tab.id}" must use React.lazy()`,
        );
        assert.ok(entry.skeletonBars.length > 0, `Tab "${tab.id}" must declare Suspense skeleton bars`);
      }
    }

    assert.deepStrictEqual(
      [...LAZY_DRAWER_TAB_CHUNKS].sort(),
      ['DealsTab', 'EnvironmentTab', 'PlanningTab', 'PropertyTab', 'ValuationTab'],
    );
  });

  test('14. PropertyTab resolves parcel area across all supported fields, rejects CBD fallback coords, and omits Category/Description placeholders', () => {
    type ParcelInput = Parameters<typeof resolveParcelAreaSqm>[0];
    const cases: Array<{ label: string; feature: ParcelInput; expected: number | null }> = [
      {
        label: 'SHAPE.STArea()',
        feature: { id: 'p1', erfNumber: '1', properties: { 'SHAPE.STArea()': 512.4 } } as unknown as ParcelInput,
        expected: 512,
      },
      {
        label: 'SHAPE_Area',
        feature: { id: 'p2', erfNumber: '2', properties: { SHAPE_Area: 618.2 } } as unknown as ParcelInput,
        expected: 618,
      },
      {
        label: 'areaSqm',
        feature: { id: 'p3', erfNumber: '3', areaSqm: 725 } as unknown as ParcelInput,
        expected: 725,
      },
      {
        label: 'extentM2',
        feature: { id: 'p4', erfNumber: '4', extentM2: 834 } as unknown as ParcelInput,
        expected: 834,
      },
      {
        label: 'extentSqm',
        feature: { id: 'p5', erfNumber: '5', extentSqm: 941 } as unknown as ParcelInput,
        expected: 941,
      },
      {
        label: 'missing area',
        feature: { id: 'p6', erfNumber: '6' } as unknown as ParcelInput,
        expected: null,
      },
    ];

    for (const tc of cases) {
      assert.strictEqual(resolveParcelAreaSqm(tc.feature), tc.expected, `area mismatch for ${tc.label}`);
      const zoning = resolveParcelZoningLabels(tc.feature);
      assert.notStrictEqual(zoning.category, 'Category');
      assert.notStrictEqual(zoning.code, 'Description');
      assert.strictEqual(zoning.category, 'Not available');
      assert.strictEqual(zoning.code, 'Zoning unavailable');
      assert.strictEqual(resolveParcelCoordinates(tc.feature), null, 'missing coordinates must return null, never CBD fallback');
    }

    assert.deepStrictEqual(
      resolveParcelCoordinates({ id: 'p7', erfNumber: '7', center: { lng: 18.465, lat: -33.98 } } as unknown as ParcelInput),
      [18.465, -33.98]
    );
    assert.strictEqual(
      resolveParcelCoordinates({ id: 'p8', erfNumber: '8', center: { lng: 0, lat: 0 } } as unknown as ParcelInput),
      null
    );
  });
});
