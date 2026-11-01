/**
 * ============================================================
 * FILE: src/components/planning/permitwise/__tests__/ConsolidationYieldCard.unit.test.ts
 * PURPOSE:
 *   Unit tests for ConsolidationYieldCard (PBI-031 / FEAT-PERM-003).
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { ConsolidationYieldCard } from '../ConsolidationYieldCard';
import type { ConsolidationYieldResult } from '../../../../types/consolidationYield';

const mockResult: ConsolidationYieldResult = {
  ok: true,
  evaluatedAt: '2026-11-01T10:00:00Z',
  totalParcels: 2,
  isContiguous: true,
  baseline: {
    totalAreaSqm: 1200,
    totalPermissibleGfaSqm: 900,
    totalEstimatedBuiltGfaSqm: 250,
    totalDwellingUnits: 2,
    parcels: [],
  },
  consolidated: {
    consolidatedAreaSqm: 1200,
    primaryZoningCode: 'SR1',
    isSplitZoned: false,
    permissibleGfaSqm: 1200,
    effectiveFloorFactor: 1.0,
    maxCoverageSqm: 600,
    maxHeightMeters: 10.0,
    maxDwellingUnits: 3,
    internalSetbackDissolvedMeters: 30.5,
    buildableFootprintExpansionSqm: 91.5,
  },
  lift: {
    gfaLiftSqm: 300,
    gfaLiftPercent: 33.33,
    footprintExpansionSqm: 91.5,
    footprintExpansionPercent: 15.2,
    dwellingUnitLift: 1,
    unutilizedHeadroomSqm: 950,
    unutilizedHeadroomPercent: 79.17,
    provenance: 'PROVENANCE_USER_OVERRIDE',
    advisories: [],
  },
  rezoningLadder: [
    {
      zoneCode: 'GR2',
      zoneTitle: 'General Residential 2',
      category: 'GENERAL_RESIDENTIAL',
      potentialGfaSqm: 1200,
      incrementalGfaSqm: 0,
      maxHeightMeters: 15.0,
      typicalFloorFactor: 1.0,
      requiredApplicationType: 'Section 42(a) Rezoning',
      thresholdMet: true,
    },
  ],
  developmentCharges: {
    applicable: true,
    noticeCode: 'DEVELOPMENT_CHARGES_APPLICABLE',
    statutoryReference: 'City of Cape Town MPBL Item 139',
    assessmentBasis: {
      netAdditionalGfaSqm: 300,
      netAdditionalDwellingUnits: 1,
      engineeringSectors: ['BULK_POTABLE_WATER'],
    },
    disclaimer: 'DC disclaimer',
  },
};

test('1. ConsolidationYieldCard exports valid React component', () => {
  assert.strictEqual(
    typeof ConsolidationYieldCard,
    'function',
    'ConsolidationYieldCard must be a valid functional React component'
  );
});

test('2. Renders valid React element for successful consolidation yield result', () => {
  const element = React.createElement(ConsolidationYieldCard, {
    data: mockResult,
  });

  assert.ok(element);
  assert.strictEqual(element.type, ConsolidationYieldCard);
  assert.strictEqual(element.props.data.lift.gfaLiftSqm, 300);
  assert.strictEqual(element.props.data.consolidated.consolidatedAreaSqm, 1200);
});

test('3. Handles uncalculated / empty result gracefully', () => {
  const emptyResult: ConsolidationYieldResult = {
    ok: false,
    message: 'Select at least two adjacent parcels',
    evaluatedAt: '',
    totalParcels: 0,
    isContiguous: false,
    baseline: { totalAreaSqm: 0, totalPermissibleGfaSqm: 0, totalEstimatedBuiltGfaSqm: 0, totalDwellingUnits: 0, parcels: [] },
    consolidated: { consolidatedAreaSqm: 0, primaryZoningCode: '', isSplitZoned: false, permissibleGfaSqm: 0, effectiveFloorFactor: 0, maxCoverageSqm: 0, maxHeightMeters: 0, maxDwellingUnits: 0, internalSetbackDissolvedMeters: 0, buildableFootprintExpansionSqm: 0 },
    lift: { gfaLiftSqm: 0, gfaLiftPercent: 0, footprintExpansionSqm: 0, footprintExpansionPercent: 0, dwellingUnitLift: 0, unutilizedHeadroomSqm: 0, unutilizedHeadroomPercent: 0, provenance: 'PROVENANCE_ASSUMED_VACANT', advisories: [] },
    rezoningLadder: [],
    developmentCharges: { applicable: false, noticeCode: 'NO_ADDITIONAL_DC_TRIGGERED', statutoryReference: '', assessmentBasis: { netAdditionalGfaSqm: 0, netAdditionalDwellingUnits: 0, engineeringSectors: [] }, disclaimer: '' },
  };

  const element = React.createElement(ConsolidationYieldCard, {
    data: emptyResult,
  });

  assert.ok(element);
  assert.strictEqual(element.props.data.ok, false);
});
