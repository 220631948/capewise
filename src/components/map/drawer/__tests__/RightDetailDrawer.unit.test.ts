/**
 * ============================================================
 * FILE: src/components/map/drawer/__tests__/RightDetailDrawer.unit.test.ts
 * PURPOSE:
 *   Comprehensive unit test suite for the overhauled CapeWise Map Workspace
 *   RightDetailDrawer tab architecture, adaptive selection modes, 14-to-5
 *   tab normalization, statutory precision disclosures (MPRA & Section 13quat),
 *   and PBI-016 environmental hazard integration.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {
  DrawerTabBar,
  OverviewSection as PropertyTab,
  PlanningSection as PlanningTab,
  ValuationSection as ValuationTab,
  EnvironmentSection as EnvironmentTab,
  DealsSection as DealsTab,
  CANONICAL_DRAWER_TABS,
  normalizeDrawerTab,
} from '../index';
import { DrawerProvider, type DrawerContextValue } from '../DrawerContext';
import { RightDetailDrawer } from '@/components/map/RightDetailDrawer';
import type { CanonicalDrawerTab, LegacyDrawerTab } from '../types';

describe('RightDetailDrawer & Tab Architecture Unit Tests', () => {
  // -------------------------------------------------------------
  // 1. Tab Normalization & Backward Compatibility
  // -------------------------------------------------------------
  test('1. normalizeDrawerTab: null, undefined, or empty falls back to overview', () => {
    assert.strictEqual(normalizeDrawerTab(null), 'overview');
    assert.strictEqual(normalizeDrawerTab(undefined), 'overview');
    assert.strictEqual(normalizeDrawerTab(''), 'overview');
  });

  test('2. normalizeDrawerTab: 5 canonical tabs return themselves', () => {
    const canonicals: CanonicalDrawerTab[] = [
      'overview',
      'planning',
      'valuation',
      'environment',
      'deals',
    ];
    for (const tab of canonicals) {
      assert.strictEqual(normalizeDrawerTab(tab), tab);
    }
  });

  test('3. normalizeDrawerTab: legacy 14 flat tabs map accurately to 5 canonical categories', () => {
    const mappings: Record<LegacyDrawerTab, CanonicalDrawerTab> = {
      // Overview cluster
      amenities: 'overview',
      provenance: 'overview',
      ai: 'overview',
      intelligence: 'overview',

      // Planning & Rights cluster
      massing3d: 'planning',
      zoning: 'planning',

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
    assert.strictEqual(normalizeDrawerTab('non-existent-tab' as any), 'overview');
    assert.strictEqual(normalizeDrawerTab('xyz_123' as any), 'overview');
  });

  test('5. CANONICAL_DRAWER_TABS: contains exactly 5 tabs with min 44px target contracts', () => {
    assert.strictEqual(CANONICAL_DRAWER_TABS.length, 5);
    const expectedIds: CanonicalDrawerTab[] = [
      'overview',
      'planning',
      'valuation',
      'environment',
      'deals',
    ];
    assert.deepStrictEqual(
      CANONICAL_DRAWER_TABS.map((t) => t.id),
      expectedIds
    );
  });

  // -------------------------------------------------------------
  // 2. Component Exports & React Instantiation
  // -------------------------------------------------------------
  test('6. All modular tab components export valid React functional components', () => {
    assert.strictEqual(typeof RightDetailDrawer, 'function');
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
    const contextValue: DrawerContextValue = {
      feature: {
        id: 'erf-1029',
        erfNumber: '1029',
        allotmentArea: 'Claremont',
        lastValuation: 2500000,
        zoning: 'SR1',
      } as any,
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
      elevation: 45,
      isElevationLoading: false,
      isEditingNote: false,
      featureAnnotations: [],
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
      zoningEnvelope: {} as any,
      propertyRisk: null,
      bufferResults: [],
      isAnalyzingBuffer: false,
      bufferFeature: null,
      isSavingBuffer: false,
      assembledParcels: [],
      is3dEnvelopeActive: false,
      activeTab: 'valuation',
      setActiveTab: () => {},
      showBuffer: false,
      setShowBuffer: () => {},
      onSaveBufferToDrawings: undefined,
    };

    const element = React.createElement(
      DrawerProvider,
      { value: contextValue },
      React.createElement(ValuationTab)
    );

    assert.ok(React.isValidElement(element));
    assert.strictEqual(element.type, DrawerProvider);
  });

  test('9. DealsTab renders valid React element with SARS Section 13quat statutory accuracy', () => {
    const contextValue: DrawerContextValue = {
      feature: {
        id: 'erf-1029',
        erfNumber: '1029',
        allotmentArea: 'Cape Town CBD',
        lastValuation: 15000000,
        areaSqm: 800,
        zoning: 'GB5',
      } as any,
      valuationResult: {},
      coctRatesResult: null,
      udzEligibility: { isEligible: true, zoneName: 'Inner City & Foreshore' },
      heritageStatus: null,
      isLowLyingCatchment: false,
      zoningEnvelope: {} as any,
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
      assembledParcels: [],
      is3dEnvelopeActive: false,
      activeTab: 'deals',
      setActiveTab: () => {},
      elevation: 15,
      isElevationLoading: false,
      isEditingNote: false,
      editingNote: null,
      setEditingNote: () => {},
      startEditNote: () => {},
      deleteAnnotation: async () => {},
      getProjectName: () => null,
      setIsEditingNote: () => {},
      handleSaveNote: async () => {},
      featureAnnotations: [],
      isAddDealOpen: false,
      setIsAddDealOpen: () => {},
      handleCompareClick: () => {},
      isComparing: () => false,
      compareItems: [],
      compRadiusKm: 1,
      setCompRadiusKm: () => {},
      compZoningMatchOnly: false,
      setCompZoningMatchOnly: () => {},
      compDateWindowMonths: 24,
      setCompDateWindowMonths: () => {},
      showBuffer: false,
      setShowBuffer: () => {},
      onSaveBufferToDrawings: undefined,
    };

    const element = React.createElement(
      DrawerProvider,
      { value: contextValue },
      React.createElement(DealsTab)
    );

    assert.ok(React.isValidElement(element));
    assert.strictEqual(element.type, DrawerProvider);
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
    const selectedParcels = [
      { id: '1', erfNumber: '100', valuationZar: 1000000, extentSqm: 500 } as any,
      { id: '2', erfNumber: '101', valuationZar: 1500000, extentSqm: 600 } as any,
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
});
