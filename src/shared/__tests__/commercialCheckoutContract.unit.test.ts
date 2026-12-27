/**
 * ============================================================
 * FILE: src/shared/__tests__/commercialCheckoutContract.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared commercial checkout contract covering
 *   canonical DossierProfile parsing, order status normalization,
 *   terminal non-paid status detection, profile-specific acknowledgement
 *   copy, and cancel-URL query serialization.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMERCIAL_ORDER_STATUSES,
  DOSSIER_ACKNOWLEDGEMENT_COPY,
  ORDER_STATUS_MAX_POLL_ATTEMPTS,
  ORDER_STATUS_POLL_INTERVAL_MS,
  buildCommercialCancelQuery,
  isTerminalNonPaidOrderStatus,
  parseCommercialOrderStatus,
  parseDossierProfile,
} from '@/shared/commercialCheckoutContract';

describe('commercialCheckoutContract', () => {
  it('parses canonical DossierProfile values and safely defaults invalid inputs to TIER_1_FACTUAL', () => {
    assert.equal(parseDossierProfile('TIER_1_FACTUAL'), 'TIER_1_FACTUAL');
    assert.equal(parseDossierProfile('TIER_2_FEASIBILITY'), 'TIER_2_FEASIBILITY');
    assert.equal(parseDossierProfile('  tier_2_feasibility  '), 'TIER_2_FEASIBILITY');
    assert.equal(parseDossierProfile('UNKNOWN'), 'TIER_1_FACTUAL');
    assert.equal(parseDossierProfile(''), 'TIER_1_FACTUAL');
    assert.equal(parseDossierProfile(null), 'TIER_1_FACTUAL');
    assert.equal(parseDossierProfile(undefined), 'TIER_1_FACTUAL');
  });

  it('normalizes valid commercial order statuses and recognizes terminal non-paid statuses', () => {
    assert.deepEqual(COMMERCIAL_ORDER_STATUSES, [
      'PENDING',
      'PROCESSING',
      'PAID',
      'FAILED',
      'CANCELLED',
    ]);
    assert.equal(parseCommercialOrderStatus('PAID'), 'PAID');
    assert.equal(parseCommercialOrderStatus('failed'), 'FAILED');
    assert.equal(parseCommercialOrderStatus(' cancelled '), 'CANCELLED');
    assert.equal(parseCommercialOrderStatus('PROCESSING'), 'PROCESSING');
    assert.equal(parseCommercialOrderStatus('BOGUS'), 'PENDING');
    assert.equal(parseCommercialOrderStatus(undefined), 'PENDING');

    assert.equal(isTerminalNonPaidOrderStatus('FAILED'), true);
    assert.equal(isTerminalNonPaidOrderStatus('CANCELLED'), true);
    assert.equal(isTerminalNonPaidOrderStatus('cancelled'), true);
    assert.equal(isTerminalNonPaidOrderStatus('PAID'), false);
    assert.equal(isTerminalNonPaidOrderStatus('PENDING'), false);
    assert.equal(isTerminalNonPaidOrderStatus('PROCESSING'), false);
    assert.equal(isTerminalNonPaidOrderStatus('COMPLETE'), false);
    assert.equal(isTerminalNonPaidOrderStatus(null), false);
  });

  it('provides distinct profile-specific acknowledgement copy with no UDZ tax advice text', () => {
    const t1 = DOSSIER_ACKNOWLEDGEMENT_COPY.TIER_1_FACTUAL;
    const t2 = DOSSIER_ACKNOWLEDGEMENT_COPY.TIER_2_FEASIBILITY;

    assert.notEqual(t1.label, t2.label);
    assert.notEqual(t1.ariaLabel, t2.ariaLabel);

    for (const copy of [t1.label, t1.ariaLabel, t2.label, t2.ariaLabel]) {
      assert.doesNotMatch(copy, /\bUDZ\b/i);
      assert.doesNotMatch(copy, /tax advice/i);
      assert.doesNotMatch(copy, /tax practitioner/i);
      assert.doesNotMatch(copy, /write-off/i);
    }
  });

  it('serializes cancel URL query parameters preserving erfNumber, suburb, and profile', () => {
    const q = buildCommercialCancelQuery({
      erfNumber: ' 55443 ',
      suburb: ' Claremont ',
      profile: 'TIER_2_FEASIBILITY',
    });
    const params = new URLSearchParams(q);
    assert.equal(params.get('erfNumber'), '55443');
    assert.equal(params.get('suburb'), 'Claremont');
    assert.equal(params.get('profile'), 'TIER_2_FEASIBILITY');

    const minimal = buildCommercialCancelQuery({ erfNumber: '1029' });
    const minimalParams = new URLSearchParams(minimal);
    assert.equal(minimalParams.get('erfNumber'), '1029');
    assert.equal(minimalParams.get('suburb'), null);
    assert.equal(minimalParams.get('profile'), null);
  });

  it('caps polling at 20 attempts of 3000ms (60 seconds)', () => {
    assert.equal(ORDER_STATUS_POLL_INTERVAL_MS, 3000);
    assert.equal(ORDER_STATUS_MAX_POLL_ATTEMPTS, 20);
    assert.equal(ORDER_STATUS_POLL_INTERVAL_MS * ORDER_STATUS_MAX_POLL_ATTEMPTS, 60_000);
  });
});
