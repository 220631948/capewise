/**
 * ============================================================
 * FILE: src/utils/__tests__/dealMapHandoff.unit.test.ts
 * PURPOSE:
 *   Unit tests for `buildDealBatchMapHandoff`, `buildDealBatchSelectionFeatures`,
 *   and `computeViewportFromBounds`, verifying combined EPSG:4326 bounding-box
 *   computation, strict Null-Island `[0, 0]` rejection, and missing-coordinate
 *   accounting for multi-parcel batch "View on Map" from DealsPage.
 *
 * RESPONSIBILITIES:
 *   - Verify combined EPSG:4326 bounds cover all selected valid deals
 *   - Verify Null-Island [0, 0] and NaN/out-of-range coordinates are rejected
 *   - Verify missingCoordinatesCount accurately tracks deals without coordinates
 *   - Verify buildDealBatchSelectionFeatures emits valid GeoJSON features
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/utils/dealMapHandoff.ts.
 *
 * KEY ELEMENTS:
 *   - buildDealBatchMapHandoff
 *   - buildDealBatchSelectionFeatures
 *   - computeViewportFromBounds
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../dealMapHandoff
 *   - @/types/domain
 *
 * DATA FLOW:
 *   Input: DealRecord[] with mixed valid, missing, and Null-Island coordinates
 *   Output: TAP assertions on EPSG:4326 bounds, counts, and GeoJSON features
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created unit tests for multi-parcel deal map handoff.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDealBatchMapHandoff,
  buildDealBatchSelectionFeatures,
  computeViewportFromBounds,
} from '../dealMapHandoff';
import type { DealRecord } from '@/types/domain';

function makeDeal(overrides: Partial<DealRecord>): DealRecord {
  return {
    id: 'deal-1',
    parcelId: 'Erf 100',
    projectName: 'Test Deal',
    stage: 'lead',
    value: 1_500_000,
    ownerUid: 'user-1',
    createdAt: '2026-12-27T00:00:00.000Z',
    updatedAt: '2026-12-27T00:00:00.000Z',
    ...overrides,
  };
}

test('buildDealBatchMapHandoff computes combined EPSG:4326 bounds across multiple selected deals', () => {
  const deals: DealRecord[] = [
    makeDeal({
      id: 'd1',
      parcelId: 'Erf 101',
      projectName: 'Gardens Site',
      zoningCode: 'MU2',
      coordinates: [18.4092, -33.9308],
    }),
    makeDeal({
      id: 'd2',
      parcelId: 'Erf 202',
      projectName: 'Camps Bay Site',
      zoningCode: 'GR4',
      coordinates: [18.3782, -33.9511],
    }),
    makeDeal({
      id: 'd3',
      parcelId: 'Erf 303',
      projectName: 'Durbanville Site',
      zoningCode: 'GB1',
      coordinates: [18.6478, -33.8316],
    }),
  ];

  const handoff = buildDealBatchMapHandoff(deals, []);
  assert.equal(handoff.totalSelected, 3);
  assert.equal(handoff.validCount, 3);
  assert.equal(handoff.missingCoordinatesCount, 0);
  assert.deepEqual(handoff.bounds, [
    [18.3782, -33.9511],
    [18.6478, -33.8316],
  ]);

  const features = buildDealBatchSelectionFeatures(handoff);
  assert.equal(features.length, 3);
  assert.equal(features[0].geometry.type, 'Point');
  assert.deepEqual(features[0].geometry.coordinates, [18.4092, -33.9308]);

  const vp = computeViewportFromBounds(handoff.bounds!);
  assert.ok(vp.longitude > 18.4 && vp.longitude < 18.6);
  assert.ok(vp.latitude < -33.8 && vp.latitude > -34.0);
});

test('buildDealBatchMapHandoff strictly rejects Null-Island [0, 0] and counts missing coordinates', () => {
  const deals: DealRecord[] = [
    makeDeal({
      id: 'd-valid',
      parcelId: 'Erf 1029',
      projectName: 'Retreat Site',
      coordinates: [18.4745, -34.0631],
    }),
    makeDeal({
      id: 'd-null-island',
      parcelId: 'Erf 0000',
      projectName: 'Null Island Deal',
      coordinates: [0, 0],
    }),
    makeDeal({
      id: 'd-missing',
      parcelId: 'Erf 9999',
      projectName: 'No Coordinates Deal',
    }),
  ];

  const handoff = buildDealBatchMapHandoff(deals, []);
  assert.equal(handoff.totalSelected, 3);
  assert.equal(handoff.validCount, 1);
  assert.equal(handoff.missingCoordinatesCount, 2);
  assert.equal(handoff.items.length, 1);
  assert.equal(handoff.items[0].dealId, 'd-valid');
  assert.deepEqual(handoff.bounds, [
    [18.4745, -34.0631],
    [18.4745, -34.0631],
  ]);
});

test('buildDealBatchMapHandoff returns null bounds when no deals have valid coordinates', () => {
  const deals: DealRecord[] = [
    makeDeal({ id: 'd1', coordinates: [0, 0] }),
    makeDeal({ id: 'd2', coordinates: [Number.NaN, -33.9] }),
  ];

  const handoff = buildDealBatchMapHandoff(deals, []);
  assert.equal(handoff.validCount, 0);
  assert.equal(handoff.missingCoordinatesCount, 2);
  assert.equal(handoff.bounds, null);
  assert.equal(buildDealBatchSelectionFeatures(handoff).length, 0);
});
