/**
 * ============================================================
 * FILE: src/services/planning/__tests__/ssruComplianceService.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying SsruComplianceService fire-wall checklist,
 *   pre-approved plan typology matching, DC rebate flags, fail-closed
 *   Standard parking, manual override advisory notices, and disclaimers.
 *
 * ARCHITECTURE ROLE:
 *   Hermetic domain unit test auto-discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../SsruComplianceService
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SSRU_ADVISORY_DISCLAIMER,
  SsruComplianceService,
} from '../SsruComplianceService';
import type { PtZoneLookupResult } from '../ptZoneLiveAdapter';

test('Unknown live PT coverage fails closed to Standard parking and never assumes PT2 relief', () => {
  const unknownPt: PtZoneLookupResult = {
    zone: 'unknown',
    coverageStatus: 'unknown',
    parkingWaiverVerified: false,
    zoneId: null,
    zoneLabel: 'Unverified',
    areaName: null,
    gazetteReference: null,
    dataSource: 'unavailable',
    datasetId: 'coct-pt-areas-live',
    retrievedAt: '2026-12-28T10:00:00.000Z',
    provenanceNote: 'Upstream timeout',
    liveFallbackReason: 'ETIMEDOUT',
  };

  const evalResult = SsruComplianceService.evaluate({
    zoningCode: 'SR2',
    erfAreaSqm: 260,
    ptZoneLookup: unknownPt,
  });

  assert.equal(evalResult.eligibility.eligible, true);
  assert.equal(evalResult.eligibility.tier, 'fast_track');
  assert.equal(evalResult.parking.liveZone, 'unknown');
  assert.equal(evalResult.parking.effectiveZone, 'Standard');
  assert.equal(evalResult.parking.waiverVerified, false);
  assert.equal(evalResult.parking.baysRequiredForSsru, 8);
  assert.equal(evalResult.parking.baysSaved, 0);

  // Fire-wall checklist includes 0.0m boundary requirement for SR2
  const fwItem = evalResult.firewallChecklist.find((item) => item.id === 'fw-zero-boundary');
  assert.ok(fwItem);
  assert.equal(fwItem.status, 'action_required');
  assert.ok(fwItem.citation.includes('SANS 10400-T'));

  // At least one pre-approved typology fits a 260m² SR2 erf
  const fitting = evalResult.matchedTypologies.filter((t) => t.fitsParcel);
  assert.ok(fitting.length >= 2, 'Expected multiple CoCT pre-approved typologies to fit 260m² SR2');

  // SR2 qualifies for DC rebate candidate flag with citations and disclaimer
  assert.equal(evalResult.dcRebate.eligible, true);
  assert.equal(evalResult.dcRebate.rebateTier, 'full_exemption_candidate');
  assert.ok(evalResult.dcRebate.citations.length >= 2);
  assert.equal(evalResult.advisoryDisclaimer, SSRU_ADVISORY_DISCLAIMER);
});

test('Manual PT2 override recalculates bays saved while flagging unverified advisory status', () => {
  const evalResult = SsruComplianceService.evaluate({
    zoningCode: 'GR2',
    erfAreaSqm: 550,
    ptZoneLookup: null,
    manualParkingZoneOverride: 'PT2',
  });

  assert.equal(evalResult.parking.liveZone, 'unknown');
  assert.equal(evalResult.parking.effectiveZone, 'PT2');
  assert.equal(evalResult.parking.isManualOverride, true);
  assert.equal(evalResult.parking.waiverVerified, false);
  assert.equal(evalResult.parking.baysRequiredForSsru, 0);
  assert.equal(evalResult.parking.baysSaved, 15);
  assert.ok(evalResult.parking.advisoryNote.includes('Manual override active'));
});
